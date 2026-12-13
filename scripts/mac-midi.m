// Optional local input for Patchpad on macOS 12+. With no arguments, list
// online sources. With one CoreMIDI ID, send three-byte messages to stdout.
// Status bytes 0, 1 and 2 signal offline, connected and open failure.
#import <Foundation/Foundation.h>
#import <CoreMIDI/CoreMIDI.h>
#import <unistd.h>

static MIDIUniqueID wanted;
static MIDIPortRef port;
static MIDIEndpointRef connected;

static NSString *property(MIDIObjectRef obj, CFStringRef key) {
    CFStringRef text = NULL;
    if (MIDIObjectGetStringProperty(obj, key, &text) != noErr || !text) return @"";
    return [CFBridgingRelease(text) stringByTrimmingCharactersInSet:
        NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

static bool sourceID(MIDIEndpointRef src, MIDIUniqueID *value) {
    SInt32 offline = 0;
    MIDIObjectGetIntegerProperty(src, kMIDIPropertyOffline, &offline);
    return !offline && MIDIObjectGetIntegerProperty(src, kMIDIPropertyUniqueID, value) == noErr;
}

static void list(void) {
    NSMutableArray *devices = [NSMutableArray array];
    for (ItemCount i = 0; i < MIDIGetNumberOfSources(); i++) {
        MIDIEndpointRef src = MIDIGetSource(i);
        MIDIUniqueID uid;
        if (!sourceID(src, &uid)) continue;
        NSString *name = property(src, kMIDIPropertyDisplayName);
        if (!name.length) name = property(src, kMIDIPropertyName);
        NSString *maker = property(src, kMIDIPropertyManufacturer);
        if (maker.length && ![name localizedCaseInsensitiveContainsString:maker]) {
            name = name.length ? [NSString stringWithFormat:@"%@ %@", maker, name] : maker;
        }
        if (!name.length) name = [NSString stringWithFormat:@"Mac MIDI input %lu", (unsigned long)i + 1];
        [devices addObject:@{@"uid": @(uid), @"name": name}];
    }
    NSData *json = [NSJSONSerialization dataWithJSONObject:devices options:0 error:nil];
    [NSFileHandle.fileHandleWithStandardOutput writeData:json];
}

static void sendBytes(UInt8 status, UInt8 a, UInt8 b) {
    UInt8 bytes[] = {status, a, b};
    if (write(STDOUT_FILENO, bytes, sizeof(bytes)) != sizeof(bytes)) _exit(1);
}

static void event(void *context, MIDITimeStamp time, MIDIUniversalMessage message) {
    if (message.type != kMIDIMessageTypeChannelVoice1) return;
    const __typeof__(message.channelVoice1) voice = message.channelVoice1;
    UInt8 status = (voice.status << 4) | voice.channel;
    UInt8 a, b;
    if (voice.status == kMIDICVStatusNoteOn || voice.status == kMIDICVStatusNoteOff) {
        a = voice.note.number;
        b = voice.note.velocity;
    } else if (voice.status == kMIDICVStatusControlChange) {
        a = voice.controlChange.index;
        if (a != 64 && a != 120 && a != 121 && a < 123) return;
        b = voice.controlChange.data;
    } else return;
    // Keep pipe I/O off CoreMIDI's real-time callback thread.
    dispatch_async(dispatch_get_main_queue(), ^{
        if (connected == (MIDIEndpointRef)(uintptr_t)context) sendBytes(status, a, b);
    });
}

static void update(bool initial) {
    MIDIEndpointRef next = 0;
    for (ItemCount i = 0; i < MIDIGetNumberOfSources(); i++) {
        MIDIEndpointRef src = MIDIGetSource(i);
        MIDIUniqueID uid;
        if (sourceID(src, &uid) && uid == wanted) {
            next = src;
            break;
        }
    }
    if (!initial && next == connected) return;
    if (connected) {
        MIDIPortDisconnectSource(port, connected);
        connected = 0;
        sendBytes(0, 0, 0);
    }
    if (!next) {
        if (initial) sendBytes(0, 0, 0);
        return;
    }
    if (MIDIPortConnectSource(port, next, (void *)(uintptr_t)next) != noErr) {
        sendBytes(2, 0, 0);
        exit(1);
    }
    connected = next;
    sendBytes(1, 0, 0);
}

int main(int argc, char **argv) {
    @autoreleasepool {
        MIDIClientRef client;
        if (MIDIClientCreateWithBlock(CFSTR("Patchpad"), &client, ^(const MIDINotification *note) {
            if (note->messageID == kMIDIMsgSetupChanged || note->messageID == kMIDIMsgObjectAdded ||
                note->messageID == kMIDIMsgObjectRemoved || note->messageID == kMIDIMsgPropertyChanged) {
                dispatch_async(dispatch_get_main_queue(), ^{ if (port) update(false); });
            }
        }) != noErr) return 1;
        if (argc == 1) {
            list();
            MIDIClientDispose(client);
            return 0;
        }
        wanted = (MIDIUniqueID)strtol(argv[1], NULL, 10);
        if (MIDIInputPortCreateWithProtocol(client, CFSTR("Patchpad notes"), kMIDIProtocol_1_0,
            &port, ^(const MIDIEventList *events, void *context) {
                MIDIEventListForEachEvent(events, event, context);
            }) != noErr) return 1;
        // The parent's pipe closes even if the Node process exits unexpectedly.
        NSFileHandle.fileHandleWithStandardInput.readabilityHandler = ^(NSFileHandle *handle) {
            if (handle.availableData.length == 0) exit(0);
        };
        update(true);
        CFRunLoopRun();
    }
    return 0;
}
