// The app observer: the soft keyboard and the focused field, read from inside the app under test, so a person's
// Capture my steps no longer needs an XCUITest runner attached to their app (an attached runner made a busy SwiftUI app
// visibly lag, with no query running). Linked into libtapflow-nethook.dylib, which `DYLD_INSERT_LIBRARIES` loads into
// every process of the simulator; the gate below keeps it to the one app `TAPFLOW_OBSERVE_BUNDLE` names.
//
// It answers only when asked, once per request, in the XCUITest runner's own shapes (`/keyboard`, `/field`), so the
// agent parses both the same way (`toKeyboardState`, `toFocusedField`). The protocol and its rules are in
// packages/ios-agent/AGENTS.md, "App observer". It also answers the UI tree (`tree:` requests, #1505), XCUITest's own
// snapshot taken in the app: "The UI tree from inside the app" there.
//
// **No UIKit or CoreGraphics at link time.** Every process loads this, daemons included, and the gate runs only after
// load: UIKit is reached at run time, after the gate, by class name, selector and the string values of its constants.
#import <Foundation/Foundation.h>
#import <dlfcn.h>
#import <fcntl.h>
#import <time.h>
#import <objc/message.h>
#import <objc/runtime.h>
#import <stdlib.h>
#import <string.h>
#import <sys/stat.h>
#import <unistd.h>

#include "main-bundle.h"

typedef struct { double x, y, w, h; } TFORect;
typedef struct { double x, y; } TFOPoint;

static NSString *g_dir;          // /tmp/tapflow-observe-<udid>, 0700
static NSString *g_bundle;
static TFORect g_keyboard;       // the last end frame, screen points
static BOOL g_have_keyboard;
static BOOL g_keyboard_down = YES;
static BOOL g_coming_up = YES;   // launched or entering the foreground, not yet active

// ── run-time UIKit ───────────────────────────────────────────────────────────

static id tfo_send(id target, const char *sel) {
  SEL s = sel_registerName(sel);
  return [target respondsToSelector:s] ? ((id (*)(id, SEL))objc_msgSend)(target, s) : nil;
}

static BOOL tfo_bool(id target, const char *sel) {
  SEL s = sel_registerName(sel);
  return [target respondsToSelector:s] ? ((BOOL (*)(id, SEL))objc_msgSend)(target, s) : NO;
}

static double tfo_double(id target, const char *sel) {
  SEL s = sel_registerName(sel);
  return [target respondsToSelector:s] ? ((double (*)(id, SEL))objc_msgSend)(target, s) : 0;
}

static NSInteger tfo_int(id target, const char *sel) {
  SEL s = sel_registerName(sel);
  return [target respondsToSelector:s] ? ((NSInteger (*)(id, SEL))objc_msgSend)(target, s) : 0;
}

// A CGRect is four doubles on arm64; read and return it without naming CGRect.
static TFORect tfo_rect(id target, const char *sel) {
  SEL s = sel_registerName(sel);
  if (![target respondsToSelector:s]) return (TFORect){0, 0, 0, 0};
  return ((TFORect (*)(id, SEL))objc_msgSend)(target, s);
}

static TFORect tfo_rect_of(NSValue *v) {
  TFORect r = {0, 0, 0, 0};
  NSUInteger size = 0;
  if (v) NSGetSizeAndAlignment(v.objCType, &size, NULL);
  if (size == sizeof r) [v getValue:&r size:sizeof r];
  return r;
}

static id tfo_app(void) { return tfo_send((id)NSClassFromString(@"UIApplication"), "sharedApplication"); }

static id tfo_key_window(void) {
  Class sceneClass = NSClassFromString(@"UIWindowScene");
  for (id scene in tfo_send(tfo_app(), "connectedScenes")) {
    if (![scene isKindOfClass:sceneClass]) continue;
    for (id w in tfo_send(scene, "windows")) if (tfo_bool(w, "isKeyWindow")) return w;
  }
  return nil;
}

// The first responder, found the way UIKit finds it: an action sent to nil goes to it. `-[UIWindow firstResponder]`
// named a SwiftUI field while a UIKit one had focus on iOS 27 (measured with the probe app).
static __weak id g_responder;
static void tfo_capture(id self, SEL _cmd, id sender) { g_responder = self; }
static id tfo_first_responder(void) {
  static dispatch_once_t once;
  SEL sel = sel_registerName("tapflow_captureFirstResponder:");
  dispatch_once(&once, ^{ class_addMethod(NSClassFromString(@"UIResponder"), sel, (IMP)tfo_capture, "v@:@"); });
  g_responder = nil;
  SEL send = sel_registerName("sendAction:to:from:forEvent:");
  id app = tfo_app();
  if ([app respondsToSelector:send]) ((BOOL (*)(id, SEL, SEL, id, id, id))objc_msgSend)(app, send, sel, nil, nil, nil);
  return g_responder;
}

// A text class of UIKit's own (SwiftUI's and React Native's fields are subclasses).
static BOOL tfo_is_text(id r) {
  return [r isKindOfClass:NSClassFromString(@"UITextField")] || [r isKindOfClass:NSClassFromString(@"UITextView")];
}

// The view under `view` that is first responder, depth first, within `budget` views. The responder chain above asks each
// responder whether it can perform the action, so a field that answers no to every action (React Native's
// `contextMenuHidden`, measured with the sample's "No menu" field on iOS 26.5) is passed over for its superview: the read
// named no field and typing into it answered done unread, with the field empty.
static id tfo_find_first_responder(id view, int *budget) {
  if (view == nil || (*budget)-- <= 0) return nil;
  if (tfo_bool(view, "isFirstResponder")) return view;
  for (id sub in tfo_send(view, "subviews")) {
    id found = tfo_find_first_responder(sub, budget);
    if (found) return found;
  }
  return nil;
}

// The first responder, as reads and inserts see it: the responder chain's, or the view walk's when the chain's is no
// text field.
static id tfo_focused(id window) {
  id r = tfo_first_responder();
  if (!tfo_is_text(r)) {
    int budget = 5000;
    id found = tfo_find_first_responder(window, &budget);
    if (tfo_is_text(found)) r = found;
  }
  return r;
}

static BOOL tfo_active(void) { return tfo_int(tfo_app(), "applicationState") == 0; }  // UIApplicationStateActive

// ── the answer, in the runner's shapes ───────────────────────────────────────

/**
 * The runner's `/keyboard`: `shown` true with `rect` (normalised to the key window, its top clipped to the window and
 * its height running to the window's bottom) or false, the interface orientation, and the app's state
 * (`applicationState`), from which the agent judges whether the app is in front (`AppObserver.keyboardOf`). Shown only when the end frame overlaps the window by more
 * than a point each way (EarlGrey's rule), so an input accessory alone (hardware keyboard) or a frame parked below the
 * screen is not a keyboard.
 */
static NSDictionary *tfo_keyboard(id window) {
  NSNumber *orientation = @(tfo_int(tfo_send(window, "windowScene"), "interfaceOrientation"));
  // The app's state rides along: an app keeps running for a while after it leaves the foreground (measured on iOS 27:
  // answering 3 s after Home, after its own DidEnterBackground), so being able to answer does not mean being in front.
  // The agent reads background as the runner's "not in front", and an inactive app's keyboard as unknown when it is
  // up — Home was just pressed, or an alert sits over it — and as itself when it is down (a permission alert's tap).
  NSNumber *state = @(tfo_int(tfo_app(), "applicationState"));
  // No key window (a scene going away): nothing to say where the keyboard is. Without `shown` the agent reads unknown;
  // "down" would turn a touch on the home screen into an app tap.
  if (!window) return @{ @"orientation": orientation, @"state": state };
  TFORect w = tfo_rect(window, "frame");
  if (g_keyboard_down || !g_have_keyboard || w.w <= 0 || w.h <= 0) return @{ @"shown": @NO, @"orientation": orientation, @"state": state };
  TFORect k = g_keyboard;
  double ox = fmax(k.x, w.x), oy = fmax(k.y, w.y);
  double ow = fmin(k.x + k.w, w.x + w.w) - ox, oh = fmin(k.y + k.h, w.y + w.h) - oy;
  if (ow <= 1 || oh <= 1) return @{ @"shown": @NO, @"orientation": orientation, @"state": state };
  return @{ @"shown": @YES, @"orientation": orientation, @"state": state, @"rect": @{
    @"x": @((k.x - w.x) / w.w), @"y": @((oy - w.y) / w.h), @"width": @(k.w / w.w), @"height": @((w.y + w.h - oy) / w.h),
  } };
}

/**
 * The runner's `/field`: the focused field's identifier, placeholder, frame (points, in the window: the runner's
 * screen points for a full-screen window, which an iPhone app's always is; an iPad split view would differ), `type`, and its
 * value when it is not secure; or `{reason}`. Not secure is believed only from UIKit's own text classes (SwiftUI's and
 * React Native's fields are subclasses) and from a web view's page (below); any other responder — a WKWebView, whose field lives in another process, Flutter, a
 * custom UITextInput — answers `reason: secure`, which flow-runner treats as a secret. A web view's answer is then
 * replaced by what its page says it has focused (`tfo_web_field`, #1454). An app that is not active takes no typing, so
 * what is typed then goes elsewhere (a system sign-in alert's password field among them): `secure` too.
 */
static NSDictionary *tfo_field(id window, NSDictionary *keyboard) {
  if (!tfo_active()) return @{ @"reason": @"secure", @"keyboard": keyboard };
  id r = tfo_focused(window);
  if (r == nil) return @{ @"reason": @"no-focus", @"keyboard": keyboard };
  if (!tfo_is_text(r)) return @{ @"reason": @"secure", @"keyboard": keyboard };
  BOOL secure = tfo_bool(r, "isSecureTextEntry");
  NSString *ident = tfo_send(r, "accessibilityIdentifier");
  NSString *placeholder = [r isKindOfClass:NSClassFromString(@"UITextField")] ? tfo_send(r, "placeholder") : nil;
  TFORect f = {0, 0, 0, 0};
  SEL convert = sel_registerName("convertRect:toView:");
  if ([r respondsToSelector:convert]) {
    TFORect bounds = tfo_rect(r, "bounds");
    f = ((TFORect (*)(id, SEL, TFORect, id))objc_msgSend)(r, convert, bounds, window);
  }
  NSMutableDictionary *out = [@{
    @"identifier": [ident isKindOfClass:NSString.class] ? ident : @"",
    @"placeholder": [placeholder isKindOfClass:NSString.class] ? placeholder : @"",
    @"frame": @{ @"x": @(f.x), @"y": @(f.y), @"width": @(f.w), @"height": @(f.h) },
    @"type": secure ? @"secure" : @"text",
    @"keyboard": keyboard,
  } mutableCopy];
  // Whether a ⌘V would paste (F8): a field that refuses `paste:` drops the agent's chord, measured on iOS 26.5 with the
  // sample's "Code" and "No menu" fields. UIKit also answers no with nothing on the pasteboard, so whether it holds text
  // rides along, and only a no with text on it is a refusal. `hasStrings` is a detection call: it raises no paste
  // prompt. Both for a secure field too: neither says anything about its value.
  SEL canPerform = sel_registerName("canPerformAction:withSender:");
  if ([r respondsToSelector:canPerform]) {
    // The pasteboard first, for the agent's own write just before the chord: one the app sees only between the two reads
    // then reads as not a refusal. A pasteboard cleared between them would read as one; nothing the agent does clears it
    // before the outcome (the restore comes after).
    id board = tfo_send((id)NSClassFromString(@"UIPasteboard"), "generalPasteboard");
    BOOL hasText = board != nil && tfo_bool(board, "hasStrings");
    out[@"paste"] = @(((BOOL (*)(id, SEL, SEL, id))objc_msgSend)(r, canPerform, sel_registerName("paste:"), nil));
    if (board) out[@"pasteboardHasText"] = @(hasText);
  }
  if (secure) { out[@"reason"] = @"secure"; return out; }
  NSString *value = tfo_send(r, "text");
  out[@"value"] = [value isKindOfClass:NSString.class] ? value : @"";
  return out;
}

/** `json` at `path`, written 0600 under the 0700 directory and renamed into place whole. */
static void tfo_write_data(NSString *path, NSData *json) {
  NSString *tmp = [path stringByAppendingString:@".tmp"];
  int fd = open(tmp.fileSystemRepresentation, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW, 0600);
  if (fd < 0) return;
  BOOL whole = write(fd, json.bytes, json.length) == (ssize_t)json.length;
  close(fd);
  if (whole) rename(tmp.fileSystemRepresentation, path.fileSystemRepresentation);
  else unlink(tmp.fileSystemRepresentation);
}

/** `body` as JSON at `path`. */
static void tfo_write(NSString *path, NSDictionary *body) {
  NSData *json = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil];
  if (json) tfo_write_data(path, json);
}

// ── the UI tree, as XCUITest's snapshot sees it (#1505) ──────────────────────
//
// The XCUITest runner gets its tree by having testmanagerd ask the app for `-[UIApplication
// _accessibilityUserTestingSnapshotWithOptions:]` (UIAccessibility's own code), on the main thread, with the options
// below; the runner's 0.2–0.7 s a read is mostly XCTest's work after that. Asked here, in the same process, it is the
// same snapshot for 4–100 ms and no runner attached (measured, iOS 26.5 and 27.0; AGENTS.md, "The UI tree from inside
// the app"). Three things make it the runner's tree and not VoiceOver's, each measured against the runner:
// - **Asked as XCTest asks**: `_AXSetRequestingClient(2)` around the call, XCTest's client type (read inside this
//   method while the runner asked). Without it automation-only elements are missing (Contacts' avatar buttons) and
//   labels carry U+2060 word joiners the runner's do not.
// - **The element type is attribute 5058**, UIKit's automation type in `XCUIElementType`'s numbering; 5003 is the class.
// - **Frames are `AXValue`s**, read with AXRuntime's `AXValueGetValue` (type 3, a CGRect in screen points).
// What runs on the main thread is the snapshot (Apple's, the same work the runner makes the app do) and the copy into
// plain values below; the JSON and the file are written off it. Anything unexpected answers a reason and the agent reads
// the runner instead: this never answers a partial tree.

/** XCTest's requesting client type: what `AXRequestingClient()` read inside the snapshot while the runner asked. */
#define TFO_XCTEST_CLIENT 2
/** More nodes than this is not a screen anyone taps through: the runner reads it. Ice Cubes' server list is 282. */
#define TFO_TREE_MAX_NODES 5000
#define TFO_TREE_MAX_DEPTH 256

static void (*g_ax_set_client)(int);
static void (*g_ax_reset_client)(void);
static CFTypeID (*g_ax_value_type_id)(void);
static int (*g_ax_value_type)(CFTypeRef);
static Boolean (*g_ax_value_get)(CFTypeRef, int, void *);

static BOOL tfo_ax_runtime(void) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    void *h = dlopen("/System/Library/PrivateFrameworks/AXRuntime.framework/AXRuntime", RTLD_NOW | RTLD_NOLOAD);
    if (!h) h = dlopen("/System/Library/PrivateFrameworks/AXRuntime.framework/AXRuntime", RTLD_NOW);
    if (!h) return;
    g_ax_set_client = (void (*)(int))dlsym(h, "_AXSetRequestingClient");
    g_ax_reset_client = (void (*)(void))dlsym(h, "_AXResetRequestingClient");
    g_ax_value_type_id = (CFTypeID (*)(void))dlsym(h, "AXValueGetTypeID");
    g_ax_value_type = (int (*)(CFTypeRef))dlsym(h, "AXValueGetType");
    g_ax_value_get = (Boolean (*)(CFTypeRef, int, void *))dlsym(h, "AXValueGetValue");
  });
  return g_ax_set_client && g_ax_reset_client && g_ax_value_type_id && g_ax_value_type && g_ax_value_get;
}

/** A snapshot attribute by number: the dictionary is keyed by the number, as an NSNumber or its string. */
static id tfo_attr(NSDictionary *attrs, int n) {
  id v = attrs[@(n)];
  return v ?: attrs[[NSString stringWithFormat:@"%d", n]];
}

// Copied: the app may hand over a mutable string it goes on changing on the main queue while the answer is serialized
// on another.
static NSString *tfo_text_of(id v) {
  if ([v isKindOfClass:NSString.class]) return [v copy];
  if ([v isKindOfClass:NSAttributedString.class]) return [((NSAttributedString *)v).string copy];
  if ([v isKindOfClass:NSNumber.class]) return [v stringValue];
  return nil;
}

// Set by a frame with a NaN or infinite side: the tree is declined, never sent with a frame made up for it. Main queue
// only, as the walk is.
static BOOL g_tree_nonfinite = NO;

/** One snapshot node and its children, depth first, as the runner's debugDescription lists them. NO when the tree is not
 *  one to answer (too deep, too many nodes, a frame that is not a number): the agent then reads the runner. A node standing for content another
 *  process draws (a WKWebView's page), whose elements the snapshot does not hold, is marked `r`: the agent reads the
 *  runner when one is in view. */
static BOOL tfo_tree_walk(NSDictionary *node, int depth, NSMutableArray *out) {
  if (![node isKindOfClass:NSDictionary.class]) return YES;
  if (depth > TFO_TREE_MAX_DEPTH || out.count >= TFO_TREE_MAX_NODES) return NO;
  NSDictionary *attrs = node[@"UIAccessibilitySnapshotKeyAttributes"];
  if (![attrs isKindOfClass:NSDictionary.class]) attrs = @{};
  NSMutableDictionary *n = [NSMutableDictionary dictionary];
  if ([tfo_attr(attrs, 5003) isEqual:@"AXRemoteElement"]) n[@"r"] = @1;
  n[@"d"] = @(depth);
  id type = tfo_attr(attrs, 5058);
  // Rebuilt as an integer: the app's own NSNumber could hold a NaN, which NSJSONSerialization throws on.
  n[@"y"] = @([type isKindOfClass:NSNumber.class] ? [type integerValue] : 0);
  // The low 32 bits only: JSON numbers past 2^53 lose their low bits in the agent, and the traits read (button 0,
  // selected 3, keyboard focus 21) are all below 32. Bit 53 (a switch) is read from the type instead.
  id traits = tfo_attr(attrs, 2004);
  n[@"t"] = @([traits isKindOfClass:NSNumber.class] ? ([traits unsignedLongLongValue] & 0xFFFFFFFFull) : 0);
  id frame = tfo_attr(attrs, 2003);
  if (frame && CFGetTypeID((__bridge CFTypeRef)frame) == g_ax_value_type_id() && g_ax_value_type((__bridge CFTypeRef)frame) == 3) {
    TFORect r = {0, 0, 0, 0};
    if (g_ax_value_get((__bridge CFTypeRef)frame, 3, &r)) {
      // CGRectNull, an element with no frame (an empty SwiftUI text in Ice Cubes), is what the runner prints as
      // {{0.0, 0.0}, {0.0, 0.0}} (seen with ios-tree-parity.mjs, iOS 26.5): read as that, not declined (#1505; 23 of
      // 35 reads in its benchmark declined on it). Not for a web view's page: a zero frame would read as out of view
      // and leave its elements out; it declines as before, and the runner reads it. Any other non-finite frame still declines.
      if (!n[@"r"] && r.x == INFINITY && r.y == INFINITY && r.w == 0 && r.h == 0) r = (TFORect){0, 0, 0, 0};
      if (!isfinite(r.x) || !isfinite(r.y) || !isfinite(r.w) || !isfinite(r.h)) { g_tree_nonfinite = YES; return NO; }
      n[@"f"] = @[@(r.x), @(r.y), @(r.w), @(r.h)];
    }
  }
  NSString *label = tfo_text_of(tfo_attr(attrs, 2001)), *ident = tfo_text_of(tfo_attr(attrs, 5019));
  NSString *placeholder = tfo_text_of(tfo_attr(attrs, 5043)), *value = tfo_text_of(tfo_attr(attrs, 2158));
  if (label.length) n[@"l"] = label;
  if (ident.length) n[@"i"] = ident;
  if (placeholder.length) n[@"p"] = placeholder;
  // A value is sent for a switch only (40 Switch, 41 Toggle, 12 CheckBox): the runner reads no other, and a field's is
  // what was typed.
  NSInteger t = [type isKindOfClass:NSNumber.class] ? [type integerValue] : 0;
  if (value.length && (t == 40 || t == 41 || t == 12)) n[@"v"] = value;
  [out addObject:n];
  NSArray *children = node[@"UIAccessibilitySnapshotKeyChildren"];
  if (![children isKindOfClass:NSArray.class]) return YES;
  for (NSDictionary *c in children) if (!tfo_tree_walk(c, depth + 1, out)) return NO;
  return YES;
}

/** The tree, or `{why}` when this read is the runner's: an app not active (a system alert, Control Center: SpringBoard
 *  draws those and the snapshot cannot see them), no snapshot (app accessibility was off when the process started, the
 *  first moments after a launch, or another iOS), too many nodes, or anything that went wrong. */
static NSDictionary *tfo_tree(void) {
  if (!tfo_active()) return @{ @"why": @"inactive" };
  id app = tfo_app();
  SEL snapshot = sel_registerName("_accessibilityUserTestingSnapshotWithOptions:");
  if (![app respondsToSelector:snapshot]) return @{ @"why": @"no-snapshot" };
  if (!tfo_ax_runtime()) return @{ @"why": @"no-runtime" };
  // Read on both sides of the snapshot, as the runner reads it around its tree: a turn that finished during it is 0,
  // which the agent reads as no turn and asks the runner.
  NSInteger turnBefore = tfo_int(tfo_send(tfo_key_window(), "windowScene"), "interfaceOrientation");
  // The attributes `UIElement` is built from: label, identifier, frame, traits, type, placeholder, value, class.
  NSDictionary *opts = @{
    @"attributes": @[@2001, @5019, @2003, @2004, @5058, @5043, @2158, @5003],
    @"maxDepth": @(INT_MAX), @"maxChildren": @(INT_MAX), @"maxArrayCount": @(INT_MAX),
    @"snapshotKeyHonorModalViews": @NO, @"traverseFromParentsToChildren": @YES,
  };
  NSDictionary *snap = nil;
  g_ax_set_client(TFO_XCTEST_CLIENT);
  @try {
    snap = ((id (*)(id, SEL, id))objc_msgSend)(app, snapshot, opts);
  } @catch (NSException *e) {
    snap = nil;
  } @finally {
    g_ax_reset_client();
  }
  if (![snap isKindOfClass:NSDictionary.class]) return @{ @"why": @"empty-snapshot" };
  NSMutableArray *nodes = [NSMutableArray array];
  BOOL whole = NO;
  g_tree_nonfinite = NO;
  @try { whole = tfo_tree_walk(snap, 0, nodes); } @catch (NSException *e) { return @{ @"why": @"failed" }; }
  if (!whole) return @{ @"why": g_tree_nonfinite ? @"non-finite-frame" : @"too-large" };

  NSInteger turnAfter = tfo_int(tfo_send(tfo_key_window(), "windowScene"), "interfaceOrientation");
  return @{ @"nodes": nodes, @"orientation": @(turnBefore == turnAfter ? turnAfter : 0) };
}

/** The answer to tree request `nonce`: built on the main queue, serialized and written off it. A tree that cannot be
 *  written as JSON (a label holding half of a surrogate pair, which NSJSONSerialization refuses with no exception) is
 *  answered as declined, never left unanswered: silence would send the app's reads to the runner until it is relaunched. */
static void tfo_tree_answer(uint64_t nonce) {
  NSDictionary *tree = tfo_tree();
  NSString *path = [g_dir stringByAppendingFormat:@"/%llu.json", nonce];
  NSDictionary *head = @{ @"nonce": [NSString stringWithFormat:@"%llu", nonce], @"bundle": g_bundle, @"pid": @(getpid()) };
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSMutableDictionary *body = [head mutableCopy];
    body[@"tree"] = tree;
    body[@"reach"] = @1;   // this observer answers `reach:` requests (#1505 PR C)
    body[@"lift"] = @1;    // and `lift` (#1537)
    NSData *json = nil;
    @try { json = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil]; } @catch (NSException *e) { json = nil; }
    if (!json) {
      body[@"tree"] = @{ @"why": @"unencodable" };
      json = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil];
    }
    if (json) tfo_write_data(path, json);
  });
}

// ── where a touch meant for an element lands (#1505 PR C) ────────────────────
//
// The runner's `/reach` (TreeServer.swift `reach`), answered here where the answer is the runner's and handed back as
// `runner` where it may not be, per target: the agent asks the runner for those. Measured against the runner on five
// screens (iOS 26.5, the plan for #1505, "Spike 2"): every answer given here matched it. What makes it the runner's:
// - **Found in XCTest's snapshot, as XCTest's query finds**: the snapshot `tfo_tree` takes; an identifier matches a
//   node's identifier or its label (`matching(identifier:)` does both, measured), else the label; narrowed to the type
//   the client read only for the runner's own names, and only when that leaves any; at most 24 counted before clipping;
//   frames clipped to the first window unrounded, the nearest within 0.02, equal-frame ties one element (#1499).
// - **The point XCTest's order picks**: the visible frame's centre, then a 0.1 grid row by row, each point hit-tested in
//   the app's windows front to back. Reachable where the element hit is the target or contains it — compared by value
//   through the same snapshot (a nameless container's values match too many: its subtree is read instead).
// - **Never `occluded`**: XCTest searches beyond the grid (a dimming overlay was reached 5 pt from its edge where every
//   grid point was covered), so a target covered at every point is the runner's. So is one whose hit landed inside it or
//   on nothing, a point the soft keyboard may cover (the app's hit test does not see the keyboard's window), a system
//   scroll bar (XCTest picks another point), and every target past the time budget.
// The whole request is declined, as the tree is, when the app is not active, turned, holds a web page in view or a
// window of another frame, or the snapshot is not a tree to answer.

static TFORect g_kb_zone;        // where the soft keyboard is or may be: the union of the last begin and end frames
static BOOL g_kb_zone_on;        // from its first show until DidHide (WillHide comes before it leaves the screen)

/** The runner's `elementTypes`: the names `reach` narrows by. Any other name is looked up across every type. */
static NSSet<NSString *> *tfo_reach_narrowed(void) {
  static NSSet *set;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    set = [NSSet setWithArray:@[@"Button", @"Key", @"Link", @"StaticText", @"Image", @"Icon", @"Cell", @"Switch", @"Toggle",
      @"CheckBox", @"Slider", @"TextField", @"SecureTextField", @"SearchField", @"TextView", @"TabBar", @"TabGroup", @"Table",
      @"CollectionView", @"ScrollView", @"NavigationBar", @"WebView", @"Other"]];
  });
  return set;
}

/** The type the runner prints for a node: observerTree.ts `elementType`, which matched 2,214 of 2,214 elements. */
static NSString *tfo_type_name(NSDictionary *n) {
  static NSArray<NSString *> *names;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    names = [(@"Any Other Application Group Window Sheet Drawer Alert Dialog Button RadioButton RadioGroup CheckBox "
      "DisclosureTriangle PopUpButton ComboBox MenuButton ToolbarButton Popover Keyboard Key NavigationBar TabBar TabGroup "
      "Toolbar StatusBar Table TableRow TableColumn Outline OutlineRow Browser CollectionView Slider PageIndicator "
      "ProgressIndicator ActivityIndicator SegmentedControl Picker PickerWheel Switch Toggle Link Image Icon SearchField "
      "ScrollView ScrollBar StaticText TextField SecureTextField DatePicker TextView Menu MenuItem MenuBar MenuBarItem Map "
      "WebView IncrementArrow DecrementArrow Timeline RatingIndicator ValueIndicator SplitGroup Splitter RelevanceIndicator "
      "ColorWell HelpTag Matte DockItem Ruler RulerMarker Grid LevelIndicator Cell LayoutArea LayoutItem Handle Stepper Tab "
      "TouchBar StatusItem") componentsSeparatedByString:@" "];
  });
  NSInteger y = [n[@"y"] integerValue];
  NSString *name = y >= 0 && y < (NSInteger)names.count ? names[y] : @"Other";
  if (y == 1) name = @"Application";
  if (y == 2) name = @"Window";
  if ([name isEqualToString:@"Any"]) name = @"Other";
  if (([n[@"t"] unsignedLongLongValue] & 1) && ([name isEqualToString:@"StaticText"] || [name isEqualToString:@"Key"] || [name isEqualToString:@"PopUpButton"])) name = @"Button";
  return name;
}

static BOOL tfo_frame_of(NSDictionary *n, TFORect *out) {
  NSArray *f = n[@"f"];
  if (![f isKindOfClass:NSArray.class] || f.count != 4) return NO;
  *out = (TFORect){[f[0] doubleValue], [f[1] doubleValue], [f[2] doubleValue], [f[3] doubleValue]};
  return YES;
}

/** One element, by value: what a node from the hit element's own snapshot and a node of the app's can be compared by. */
static BOOL tfo_same_node(NSDictionary *a, NSDictionary *b) {
  if (![(a[@"l"] ?: @"") isEqualToString:(b[@"l"] ?: @"")] || ![(a[@"i"] ?: @"") isEqualToString:(b[@"i"] ?: @"")]) return NO;
  if ([a[@"y"] integerValue] != [b[@"y"] integerValue]) return NO;
  TFORect p, q;
  BOOL hp = tfo_frame_of(a, &p), hq = tfo_frame_of(b, &q);
  if (hp != hq) return NO;
  return !hp || (fabs(p.x - q.x) < 0.5 && fabs(p.y - q.y) < 0.5 && fabs(p.w - q.w) < 0.5 && fabs(p.h - q.h) < 0.5);
}

/** `o`'s snapshot as XCTest asks for it, flattened as the tree is; `shallow` for its own node only. nil when it has none. */
static NSArray *tfo_snapshot_of(id o, BOOL shallow) {
  SEL snapshot = sel_registerName("_accessibilityUserTestingSnapshotWithOptions:");
  if (![o respondsToSelector:snapshot]) return nil;
  NSDictionary *opts = @{
    @"attributes": @[@2001, @5019, @2003, @2004, @5058, @5003],
    @"maxDepth": shallow ? @0 : @(INT_MAX), @"maxChildren": shallow ? @0 : @(INT_MAX), @"maxArrayCount": @(INT_MAX),
    @"snapshotKeyHonorModalViews": @NO, @"traverseFromParentsToChildren": @YES,
  };
  NSDictionary *snap = nil;
  @try { snap = ((id (*)(id, SEL, id))objc_msgSend)(o, snapshot, opts); } @catch (NSException *e) { snap = nil; }
  if (![snap isKindOfClass:NSDictionary.class]) return nil;
  NSMutableArray *nodes = [NSMutableArray array];
  BOOL whole = NO;
  @try { whole = tfo_tree_walk(snap, 0, nodes); } @catch (NSException *e) { whole = NO; }
  return whole && nodes.count ? nodes : nil;
}

/** The app's windows that can be hit, front to back: by level, and within a level the later of a scene's windows first. */
static NSArray *tfo_windows_front_to_back(void) {
  Class sceneClass = NSClassFromString(@"UIWindowScene");
  NSMutableArray *out = [NSMutableArray array];
  for (id scene in tfo_send(tfo_app(), "connectedScenes")) {
    if (![scene isKindOfClass:sceneClass]) continue;
    for (id w in [tfo_send(scene, "windows") reverseObjectEnumerator]) {
      if (tfo_bool(w, "isHidden")) continue;
      double level = tfo_double(w, "windowLevel");
      NSUInteger k = 0;
      while (k < out.count && tfo_double(out[k], "windowLevel") >= level) k++;
      [out insertObject:w atIndex:k];
    }
  }
  return out;
}

/**
 * The accessibility element a touch at `p` (screen points) reaches in the app, or nil. A window whose accessibility hit
 * test finds nothing is passed only when UIKit's own hit test passes it too (the keyboard's text-effects window, a
 * pass-through overlay); one that takes the touch with no element under it (a plain blocking view in an overlay window
 * of the app's frame) ends the search with nil, which is the runner's to judge.
 */
static id tfo_hit(TFOPoint p, NSArray *windows) {
  SEL hit = sel_registerName("_accessibilityHitTest:withEvent:");
  SEL uikitHit = sel_registerName("hitTest:withEvent:");
  SEL convert = sel_registerName("convertPoint:fromWindow:");
  SEL inside = sel_registerName("pointInside:withEvent:");
  for (id w in windows) {
    if (![w respondsToSelector:hit] || ![w respondsToSelector:convert] || ![w respondsToSelector:inside]) continue;
    TFOPoint lp = ((TFOPoint (*)(id, SEL, TFOPoint, id))objc_msgSend)(w, convert, p, nil);
    if (!((BOOL (*)(id, SEL, TFOPoint, id))objc_msgSend)(w, inside, lp, nil)) continue;
    id h = nil;
    @try { h = ((id (*)(id, SEL, TFOPoint, id))objc_msgSend)(w, hit, lp, nil); } @catch (NSException *e) { h = nil; }
    if (h) return h;
    id v = nil;
    @try { v = [w respondsToSelector:uikitHit] ? ((id (*)(id, SEL, TFOPoint, id))objc_msgSend)(w, uikitHit, lp, nil) : w; } @catch (NSException *e) { v = w; }
    if (v) return nil;
  }
  return nil;
}

typedef NS_ENUM(int, TFOHitRelation) { TFOHitReaches, TFOHitInside, TFOHitUnsure, TFOHitElsewhere };

/** How the element hit relates to the target `nodes[ti]` (subtree ending at `ends[ti]`). */
static TFOHitRelation tfo_relate(id hit, NSArray *nodes, NSArray<NSNumber *> *ends, NSUInteger ti, NSMutableDictionary *subtrees) {
  if (!hit) return TFOHitUnsure;
  NSArray *own = tfo_snapshot_of(hit, YES);
  if (!own) return TFOHitUnsure;
  NSDictionary *h = own[0], *t = nodes[ti];
  if (tfo_same_node(h, t)) return TFOHitReaches;
  NSUInteger end = ends[ti].unsignedIntegerValue;
  // The hit's own subtree, once per element per request: whether it holds the target is what makes it an ancestor.
  NSArray *(^subtree)(void) = ^NSArray *{
    NSValue *key = [NSValue valueWithNonretainedObject:hit];
    NSArray *sub = subtrees[key];
    if (!sub) {
      sub = tfo_snapshot_of(hit, NO) ?: @[];
      subtrees[key] = sub;
      subtrees[[NSString stringWithFormat:@"keep-%p", hit]] = hit;   // the key is a pointer: kept alive for the request
    }
    return sub;
  };
  if ([h[@"l"] length] == 0 && [h[@"i"] length] == 0) {
    // Nameless: its values match too many of the target's ancestors (Ice Cubes' sheet answered 12 wrong reachables so).
    NSArray *sub = subtree();
    if (sub.count == 0) return TFOHitUnsure;
    for (NSDictionary *n in sub) if (tfo_same_node(n, t)) return TFOHitReaches;
    for (NSUInteger k = ti + 1; k < end; k++) if (tfo_same_node(nodes[k], h)) return TFOHitInside;
    return TFOHitElsewhere;
  }
  NSInteger want = [t[@"d"] integerValue] - 1;
  for (NSInteger k = (NSInteger)ti - 1; k >= 0 && want >= 0; k--) {
    if ([nodes[k][@"d"] integerValue] != want) continue;
    if (tfo_same_node(nodes[k], h)) {
      // Values are not identity: an overlay could carry an ancestor's label, type and frame. It is the ancestor only
      // when what it holds includes the target; otherwise the runner judges.
      for (NSDictionary *n in subtree()) if (tfo_same_node(n, t)) return TFOHitReaches;
      return TFOHitUnsure;
    }
    want--;
  }
  for (NSUInteger k = ti + 1; k < end; k++) if (tfo_same_node(nodes[k], h)) return TFOHitInside;
  return TFOHitElsewhere;
}

static BOOL tfo_in_rect(TFOPoint p, TFORect r) { return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h; }

static NSDictionary *tfo_runner(NSString *why) { return @{ @"state": @"runner", @"why": why }; }

/** One target, as the runner's `reach` answers it, or `runner`. */
static double tfo_mono_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
}

static NSDictionary *tfo_reach_one(NSDictionary *target, NSArray *nodes, NSArray<NSNumber *> *ends, TFORect win,
                                   NSArray *windows, NSMutableDictionary *subtrees, double deadlineMs) {
  if (![target isKindOfClass:NSDictionary.class]) return tfo_runner(@"target");
  NSString *ident = [target[@"identifier"] isKindOfClass:NSString.class] ? target[@"identifier"] : @"";
  NSString *label = [target[@"label"] isKindOfClass:NSString.class] ? target[@"label"] : @"";
  NSString *raw = [target[@"rawRole"] isKindOfClass:NSString.class] ? target[@"rawRole"] : nil;
  NSDictionary *f = [target[@"frame"] isKindOfClass:NSDictionary.class] ? target[@"frame"] : @{};
  double wx = [f[@"x"] doubleValue], wy = [f[@"y"] doubleValue], ww = [f[@"width"] doubleValue], wh = [f[@"height"] doubleValue];
  if ([raw isEqualToString:@"ScrollBar"]) return tfo_runner(@"scroll-bar");
  // The application is not one of its own descendants.
  NSMutableArray<NSNumber *> *all = [NSMutableArray array], *typed = [NSMutableArray array];
  BOOL narrow = raw && [tfo_reach_narrowed() containsObject:raw];
  for (NSUInteger k = 1; k < nodes.count; k++) {
    NSDictionary *n = nodes[k];
    NSString *l = n[@"l"] ?: @"", *i = n[@"i"] ?: @"";
    BOOL match = ident.length ? ([i isEqualToString:ident] || [l isEqualToString:ident]) : [l isEqualToString:label];
    if (!match) continue;
    [all addObject:@(k)];
    if (narrow && [tfo_type_name(n) isEqualToString:raw]) [typed addObject:@(k)];
  }
  NSArray<NSNumber *> *query = typed.count ? typed : all;
  if (query.count > 24) return tfo_runner(@"too-many");
  NSMutableArray *candidates = [NSMutableArray array];
  for (NSNumber *k in query) {
    TFORect r;
    if (!tfo_frame_of(nodes[k.unsignedIntegerValue], &r)) continue;
    double x1 = fmax(0, (r.x - win.x) / win.w), y1 = fmax(0, (r.y - win.y) / win.h);
    double x2 = fmin(1, (r.x + r.w - win.x) / win.w), y2 = fmin(1, (r.y + r.h - win.y) / win.h);
    if (!(x2 > x1 && y2 > y1)) continue;
    double d = fabs(x1 - wx) + fabs(y1 - wy) + fabs(x2 - x1 - ww) + fabs(y2 - y1 - wh);
    [candidates addObject:@{ @"k": k, @"d": @(d), @"c": @[@(x1), @(y1), @(x2 - x1), @(y2 - y1)] }];
  }
  if (query.count > 0 && candidates.count == 0) return @{ @"state": @"offscreen" };
  // Stable, as Swift's sort is not promised to be: equal distances keep the query's order, which only a tie can see.
  NSArray *nearest = [candidates sortedArrayWithOptions:NSSortStable usingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
    return [a[@"d"] compare:b[@"d"]];
  }];
  NSDictionary *first = nearest.firstObject;
  if (!first || [first[@"d"] doubleValue] >= 0.02) return @{ @"state": @"missing", @"candidates": @(candidates.count) };
  NSArray *c0 = first[@"c"];
  NSMutableArray *tied = [NSMutableArray array];
  for (NSDictionary *x in nearest) {
    if ([x[@"d"] doubleValue] - [first[@"d"] doubleValue] > 0.002) continue;
    NSArray *c = x[@"c"];
    for (int q = 0; q < 4; q++) if (fabs([c[q] doubleValue] - [c0[q] doubleValue]) >= 0.0001) return @{ @"state": @"missing", @"candidates": @(candidates.count) };
    [tied addObject:x];
  }
  // The runner answers the first hittable copy; a copy this cannot call reachable may be it.
  NSDictionary *x = tied.firstObject;
  NSUInteger ti = [x[@"k"] unsignedIntegerValue];
  if ([tfo_type_name(nodes[ti]) isEqualToString:@"ScrollBar"]) return tfo_runner(@"scroll-bar");
  TFORect r;
  tfo_frame_of(nodes[ti], &r);
  double vx1 = fmax(r.x, win.x), vy1 = fmax(r.y, win.y), vx2 = fmin(r.x + r.w, win.x + win.w), vy2 = fmin(r.y + r.h, win.y + win.h);
  if (!(vx2 > vx1 && vy2 > vy1)) return tfo_runner(@"no-visible-frame");
  // The visible frame here is clipped by the window alone. One an ancestor cuts too (a cell half out of a carousel that
  // does not span the screen) is not measured against XCTest's, whose point may land elsewhere: the runner's.
  NSInteger want = [nodes[ti][@"d"] integerValue] - 1;
  for (NSInteger k = (NSInteger)ti - 1; k >= 0 && want >= 1; k--) {
    if ([nodes[k][@"d"] integerValue] != want) continue;
    want--;
    TFORect a;
    NSInteger ky = [nodes[k][@"y"] integerValue];
    if (ky == 1 || ky == 2 || !tfo_frame_of(nodes[k], &a) || a.w <= 0 || a.h <= 0) continue;
    if (vx1 < a.x - 0.5 || vy1 < a.y - 0.5 || vx2 > a.x + a.w + 0.5 || vy2 > a.y + a.h + 0.5) return tfo_runner(@"clipped");
  }
  double vw = vx2 - vx1, vh = vy2 - vy1;
  for (int step = 0; step < 82; step++) @autoreleasepool {
    if (tfo_mono_ms() > deadlineMs) return tfo_runner(@"budget");
    TFOPoint p = step == 0 ? (TFOPoint){vx1 + vw / 2, vy1 + vh / 2}
                           : (TFOPoint){vx1 + vw * (double)((step - 1) % 9 + 1) / 10.0, vy1 + vh * (double)((step - 1) / 9 + 1) / 10.0};
    if (g_kb_zone_on && tfo_in_rect(p, g_kb_zone)) return tfo_runner(@"keyboard");
    TFOHitRelation rel = tfo_relate(tfo_hit(p, windows), nodes, ends, ti, subtrees);
    if (rel == TFOHitInside) return tfo_runner(@"inside");
    if (rel == TFOHitUnsure) return tfo_runner(@"unsure");
    if (rel == TFOHitElsewhere) continue;
    double pw = fmin(win.w, win.h), ph = fmax(win.w, win.h);
    double cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    return @{
      @"state": @"reachable",
      @"point": @[@(p.x / pw), @(p.y / ph)],
      @"atCentre": @(hypot(p.x - cx, p.y - cy) < 1.5),
      @"frame": @{ @"x": c0[0], @"y": c0[1], @"width": c0[2], @"height": c0[3] },
    };
  }
  return tfo_runner(@"covered");
}

/** Where each target in `reach.<nonce>.json` lands, or `{why}` for the whole request (the runner's then). */
static void tfo_reach_answer(uint64_t nonce, int64_t waitedMs) {
  NSString *digits = [NSString stringWithFormat:@"%llu", nonce];
  NSString *path = [g_dir stringByAppendingFormat:@"/%@.json", digits];
  NSDictionary *head = @{ @"nonce": digits, @"bundle": g_bundle, @"pid": @(getpid()) };
  void (^send)(NSDictionary *) = ^(NSDictionary *reach) {
    NSMutableDictionary *body = [head mutableCopy];
    body[@"reach"] = reach;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSData *json = nil;
      @try { json = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil]; } @catch (NSException *e) { json = nil; }
      if (!json) json = [NSJSONSerialization dataWithJSONObject:@{ @"nonce": digits, @"bundle": g_bundle, @"pid": @(getpid()), @"reach": @{ @"why": @"unencodable" } } options:0 error:nil];
      if (json) tfo_write_data(path, json);
    });
  };
  // The targets hold labels a person may have typed: read once and removed, whatever comes of the request.
  NSString *targetsPath = [g_dir stringByAppendingFormat:@"/reach.%@.json", digits];
  NSData *data = [NSData dataWithContentsOfFile:targetsPath];
  unlink(targetsPath.fileSystemRepresentation);
  NSArray *targets = nil;
  if (data) @try { targets = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil]; } @catch (NSException *e) { targets = nil; }
  if (![targets isKindOfClass:NSArray.class]) { send(@{ @"why": @"no-targets" }); return; }

  if (!tfo_active()) { send(@{ @"why": @"inactive" }); return; }
  if (![tfo_app() respondsToSelector:sel_registerName("_accessibilityUserTestingSnapshotWithOptions:")]) { send(@{ @"why": @"no-snapshot" }); return; }
  if (!tfo_ax_runtime()) { send(@{ @"why": @"no-runtime" }); return; }
  // An iPad is not measured against the runner (a floating keyboard, split views, pointer hit tests): the runner's.
  if (tfo_int(tfo_send((id)NSClassFromString(@"UIDevice"), "currentDevice"), "userInterfaceIdiom") != 0) { send(@{ @"why": @"not-phone" }); return; }
  // The budget counts from here: the snapshot is part of what the agent waits for.
  double started = tfo_mono_ms();
  double budget = fmax(0, 1000.0 - (double)waitedMs);
  // Upright only, before and after the snapshot as the tree's: where XCTest's point lands for a turned interface is
  // not measured against the runner.
  if (tfo_int(tfo_send(tfo_key_window(), "windowScene"), "interfaceOrientation") != 1) { send(@{ @"why": @"turned" }); return; }
  g_ax_set_client(TFO_XCTEST_CLIENT);
  NSArray *nodes = tfo_snapshot_of(tfo_app(), NO);
  g_ax_reset_client();
  if (!nodes) { send(@{ @"why": @"snapshot" }); return; }
  if (tfo_int(tfo_send(tfo_key_window(), "windowScene"), "interfaceOrientation") != 1) { send(@{ @"why": @"turned" }); return; }
  // Where each node's subtree ends, from the depths.
  NSMutableArray<NSNumber *> *ends = [NSMutableArray arrayWithCapacity:nodes.count];
  for (NSUInteger k = 0; k < nodes.count; k++) {
    NSInteger d = [nodes[k][@"d"] integerValue];
    NSUInteger e = k + 1;
    while (e < nodes.count && [nodes[e][@"d"] integerValue] > d) e++;
    [ends addObject:@(e)];
  }
  // The first window is the runner's (`windows.firstMatch`). Another of a different frame (an overlay window) was not
  // measured to match, nor is a web page in view, whose elements are in WebKit's process.
  TFORect win = {0, 0, 0, 0};
  BOOL haveWin = NO;
  for (NSDictionary *n in nodes) {
    if ([n[@"y"] integerValue] != 2) continue;
    TFORect r;
    if (!tfo_frame_of(n, &r)) continue;
    if (!haveWin) { if (r.w > 0 && r.h > 0) { win = r; haveWin = YES; } continue; }
    if (fabs(r.x - win.x) >= 0.5 || fabs(r.y - win.y) >= 0.5 || fabs(r.w - win.w) >= 0.5 || fabs(r.h - win.h) >= 0.5) { send(@{ @"why": @"windows" }); return; }
  }
  if (!haveWin) { send(@{ @"why": @"no-window" }); return; }
  for (NSDictionary *n in nodes) {
    if (![n[@"r"] isEqual:@1]) continue;
    TFORect r;
    if (!tfo_frame_of(n, &r) || (r.x < win.x + win.w && r.x + r.w > win.x && r.y < win.y + win.h && r.y + r.h > win.y)) { send(@{ @"why": @"web" }); return; }
  }

  // One slice of targets per turn of the main queue, so a long request does not hold the app; past the budget the rest
  // are the runner's. The agent waits 1.5 s, less what an app coming up already took.
  NSMutableArray *results = [NSMutableArray arrayWithCapacity:targets.count];
  NSMutableDictionary *subtrees = [NSMutableDictionary dictionary];
  __block BOOL moved = NO;
  __block void (^slice)(void);
  slice = ^{
    BOOL activeNow = tfo_active();
    NSArray *windows = tfo_windows_front_to_back();
    g_ax_set_client(TFO_XCTEST_CLIENT);
    // The app ran between slices: what is judged against the snapshot is judged only while the screen is still it and
    // still upright, or a target the app removed could read as reached through an ancestor that stayed.
    if (results.count > 0 && activeNow
        && (tfo_int(tfo_send(tfo_key_window(), "windowScene"), "interfaceOrientation") != 1
            || ![tfo_snapshot_of(tfo_app(), NO) isEqualToArray:nodes])) moved = YES;
    // The slice's 50 ms are for targets, counted after that snapshot: a snapshot as long as a slice would otherwise
    // leave every later slice with no target done until the budget ran out. The request's own deadline still holds.
    double t0 = tfo_mono_ms();
    while (results.count < targets.count) {
      double t = tfo_mono_ms();
      if (t - started > budget || !activeNow || moved) { [results addObject:tfo_runner(moved ? @"moved" : @"budget")]; continue; }
      if (t - t0 > 50) break;
      NSDictionary *one = nil;
      @try { one = tfo_reach_one(targets[results.count], nodes, ends, win, windows, subtrees, started + budget); } @catch (NSException *e) { one = tfo_runner(@"failed"); }
      // An answer finished past the budget is not kept: the limit is on answers, not on when one began.
      if (tfo_mono_ms() > started + budget) one = tfo_runner(@"budget");
      [results addObject:one];
    }
    g_ax_reset_client();
    if (results.count < targets.count) { dispatch_async(dispatch_get_main_queue(), slice); return; }
    send(@{ @"results": results });
    slice = nil;
  };
  slice();
}

// ── a web view's focused element (#1454) ─────────────────────────────────────

/** The WKWebView `r` is or sits in, a few views up, or nil. */
static id tfo_web_view_of(id r) {
  Class web = NSClassFromString(@"WKWebView");
  id v = r;
  for (int i = 0; v && web && i < 6; i++) {
    if ([v isKindOfClass:web]) return v;
    v = [v respondsToSelector:@selector(superview)] ? tfo_send(v, "superview") : nil;
  }
  return nil;
}

/** How long the page is given to say what it has focused before the answer goes out as it did before #1454. It answered
 *  within milliseconds (iOS 26.5); the agent waits 1.5 s for a whole read (`AppObserver.ts`), and an app coming up may
 *  already have spent up to 1 s of it, which is taken off this (down to `TFO_WEB_ANSWER_MIN_MS`). */
static const int64_t TFO_WEB_ANSWER_MS = 500;
static const int64_t TFO_WEB_ANSWER_MIN_MS = 100;

/**
 * Asked in the default client content world, which the page's own scripts can neither see nor override. A web view's
 * responder is the WKWebView whether or not an input in it has focus (measured, iOS 26.5): without asking the page, a
 * type with nothing focused was answered done with the field empty (#1454).
 */
static NSString *const TFO_WEB_FOCUS_JS =
  @"(() => {"
   // Into open shadow roots: a web component's input reports its host as the document's active element (review).
   "let e = document.activeElement;"
   "while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement;"
   "if (!e) return JSON.stringify({ kind: 'none' });"
   // A frame's element, editable text, or a custom element whose inside cannot be seen (a closed shadow root): answered
   // as before #1454, so typing into them still goes ahead.
   "if (/^(I?FRAME|OBJECT|EMBED)$/.test(e.tagName) || e.isContentEditable || e.tagName.includes('-'))"
   "  return JSON.stringify({ kind: 'other' });"
   // Checked after the editable test, so an editable page (`contenteditable` on the body) is not taken for no focus
   // (CodeRabbit on #1466).
   "if (e === document.body || e === document.documentElement) return JSON.stringify({ kind: 'none' });"
   // A built-in element that cannot take focus itself (no tabindex) is active only when focus is inside its shadow
   // root, a closed one here since the open ones were walked into above: answered as before (CodeRabbit on #1466).
   "if (!e.hasAttribute('tabindex') && /^(ARTICLE|ASIDE|BLOCKQUOTE|DIV|FOOTER|H[1-6]|HEADER|MAIN|NAV|P|SECTION|SPAN)$/.test(e.tagName))"
   "  return JSON.stringify({ kind: 'other' });"
   // A secret by any of the ways a page marks one: its type, the autofill hint, masking drawn by CSS or a masking font,
   // or a name that says so. Read as text, its value would be written into a captured flow as plain text, so a wrong
   // guess must err toward secret.
   "const style = getComputedStyle(e);"
   "const masked = (style.getPropertyValue('-webkit-text-security') || 'none') !== 'none' || /text-security/i.test(style.fontFamily || '');"
   "const hint = /password|one-time-code|cc-(number|csc|exp)/i.test(e.autocomplete || '');"
   // Whole words, camelCase and snake_case split, so `userPin` and `card_pin` count and `shipping` does not.
   "const words = ((e.name || '') + ' ' + (e.id || '')).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');"
   "const named = /\\b(pass\\w*|pin|secret|otp|cvc|cvv)\\b/i.test(words);"
   "if ((e.tagName === 'INPUT' && e.type === 'password') || hint || masked || named) return JSON.stringify({ kind: 'secure' });"
   "const text = e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && ['text', 'search', 'email', 'url', 'tel', 'number'].includes(e.type));"
   "if (e.tagName === 'INPUT' && !text) return JSON.stringify({ kind: 'other' });"
   "if (!text) return JSON.stringify({ kind: 'none' });"
   "const r = e.getBoundingClientRect();"
   // A field nobody sees (a code editor's hidden textarea, emptied after each key) cannot show a paste: as before.
   "if (r.width < 2 || r.height < 2) return JSON.stringify({ kind: 'other' });"
   "return JSON.stringify({ kind: 'text', value: String(e.value), id: e.id || '', placeholder: e.placeholder || '',"
   "  x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height });"
  "})()";

/**
 * The field answer for a web view's focused element, handed to `done` once: no editable element is `no-focus`, a
 * password (by type, autofill hint or CSS masking) `secure`, a text input or textarea its value with an identity, anything else (contenteditable, an
 * element in a frame, a date input) and a page that does not answer in time `fallback`, which is what was answered
 * before. The value never leaves this answer, as a UIKit field's does not.
 */
static void tfo_web_field(id web, id window, NSDictionary *keyboard, NSDictionary *fallback, int64_t budgetMs, void (^done)(NSDictionary *)) {
  __block BOOL answered = NO;
  void (^finish)(NSDictionary *) = ^(NSDictionary *field) {
    if (answered) return;
    answered = YES;
    done(field);
  };
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, budgetMs * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ finish(fallback); });
  SEL eval = sel_registerName("evaluateJavaScript:inFrame:inContentWorld:completionHandler:");
  id world = tfo_send((id)NSClassFromString(@"WKContentWorld"), "defaultClientWorld");
  if (![web respondsToSelector:eval] || world == nil) { finish(fallback); return; }
  void (^handler)(id, NSError *) = ^(id result, NSError *error) {
    NSData *data = [result isKindOfClass:NSString.class] ? [(NSString *)result dataUsingEncoding:NSUTF8StringEncoding] : nil;
    NSDictionary *page = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    NSString *kind = [page isKindOfClass:NSDictionary.class] ? page[@"kind"] : nil;
    if (error || ![kind isKindOfClass:NSString.class] || [kind isEqualToString:@"other"]) { finish(fallback); return; }
    if ([kind isEqualToString:@"none"]) { finish(@{ @"reason": @"no-focus", @"keyboard": keyboard }); return; }
    if ([kind isEqualToString:@"secure"]) { finish(@{ @"reason": @"secure", @"keyboard": keyboard }); return; }
    // Page points to the scroll view's content, scaled by the zoom; converting from the scroll view takes its scroll
    // (its bounds origin) into account.
    id scroll = tfo_send(web, "scrollView");
    double zoom = scroll ? ((double (*)(id, SEL))objc_msgSend)(scroll, sel_registerName("zoomScale")) : 1;
    if (zoom <= 0) zoom = 1;
    TFORect inScroll = {
      [page[@"x"] doubleValue] * zoom, [page[@"y"] doubleValue] * zoom, [page[@"w"] doubleValue] * zoom, [page[@"h"] doubleValue] * zoom,
    };
    TFORect f = inScroll;
    SEL convert = sel_registerName("convertRect:toView:");
    if (scroll && [scroll respondsToSelector:convert]) f = ((TFORect (*)(id, SEL, TFORect, id))objc_msgSend)(scroll, convert, inScroll, window);
    NSString *value = page[@"value"], *ident = page[@"id"], *placeholder = page[@"placeholder"];
    finish(@{
      @"identifier": [ident isKindOfClass:NSString.class] ? ident : @"",
      @"placeholder": [placeholder isKindOfClass:NSString.class] ? placeholder : @"",
      @"frame": @{ @"x": @(f.x), @"y": @(f.y), @"width": @(f.w), @"height": @(f.h) },
      @"type": @"text",
      @"keyboard": keyboard,
      @"value": [value isKindOfClass:NSString.class] ? value : @"",
    });
  };
  ((void (*)(id, SEL, id, id, id, id))objc_msgSend)(web, eval, TFO_WEB_FOCUS_JS, nil, world, handler);
}

/** One answer to request `nonce`: at once, or when a web view's page says what it has focused. `waitedMs` is how long
 *  it already waited for the app to come up. */
static void tfo_answer(uint64_t nonce, int64_t waitedMs) {
  id window = tfo_key_window();
  NSDictionary *keyboard = tfo_keyboard(window);
  NSString *path = [g_dir stringByAppendingFormat:@"/%llu.json", nonce];
  NSDictionary *field = tfo_field(window, keyboard);
  void (^write)(NSDictionary *) = ^(NSDictionary *f) {
    tfo_write(path, @{
      @"nonce": [NSString stringWithFormat:@"%llu", nonce], @"bundle": g_bundle, @"pid": @(getpid()),
      @"keyboard": keyboard, @"field": f,
      // This observer types on request (#1404): an agent sends `insert.*` only to one that says so. One injected at an
      // earlier boot says nothing, and gets ⌘V as before.
      @"insert": @1,
    });
  };
  // Only where the read could not see in: an active app whose responder is a web view.
  id web = tfo_active() && field[@"reason"] != nil ? tfo_web_view_of(tfo_focused(window)) : nil;
  if (web) tfo_web_field(web, window, keyboard, field, MAX(TFO_WEB_ANSWER_MIN_MS, TFO_WEB_ANSWER_MS - waitedMs), write);
  else write(field);
}

/**
 * The app left the foreground (the home screen, another app): a marker the agent reads when no answer comes, since a
 * suspended app cannot answer. `DidEnterBackground`, never resign-active, which a permission alert, Control Center and
 * the app switcher also send (measured on iOS 26.5 and 27.0).
 */
static void tfo_mark_background(BOOL away) {
  NSString *marker = [g_dir stringByAppendingPathComponent:@"background"];
  if (!away) { unlink(marker.fileSystemRepresentation); return; }
  NSData *body = [g_bundle dataUsingEncoding:NSUTF8StringEncoding];
  int fd = open(marker.fileSystemRepresentation, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW, 0600);
  if (fd < 0) return;
  (void)write(fd, body.bytes, body.length);
  close(fd);
}

// ── touches: what each touch-down hit (record-time observation) ─────────────

/*
 * While the agent records a person (a `touches` file in the directory), each touch-down is written as
 * `touch-<seq>.json`: where it landed, whether the list under it was still moving, and the accessibility element it hit
 * with its nearest button. The agent pairs it with the input it sent and gives it to the relay's capture. Measured on
 * iOS 26.5 (P0 of the record-time observation plan): with app accessibility on, SwiftUI, UIKit and React Native name
 * the element; a tap on a gliding list reads `isDecelerating`, one on the bounce at its end only `_isBouncing`.
 *
 * Nothing it writes is a value, but for whether a switch was on: a text field is named by its identifier only (its label can be what was typed), and a
 * touch on the keyboard, a web view or Flutter is written as the surface it landed on and nothing more.
 */
static IMP g_send_event;
static void tfo_take_inserts(double markerAt, BOOL ordered);
static void tfo_after_keys(double markerAt);
/** The HID usage the agent sends after writing an insert request (F20): `INSERT_MARKER_USAGE` in IOSAgent.ts. */
#define TFO_INSERT_MARKER 0x6F
/** A request older than the agent's wait (8 s) was given up on; one from before this process started was another's. */
#define TFO_INSERT_MAX_AGE_S 10
static time_t g_started;
static uint64_t g_touch_seq;

static BOOL tfo_touches_on(void) {
  struct stat st;
  return lstat([g_dir stringByAppendingPathComponent:@"touches"].fileSystemRepresentation, &st) == 0 && S_ISREG(st.st_mode);
}

static double tfo_now_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_REALTIME, &ts);
  return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
}

/**
 * When the touch happened, on `tfo_now_ms`'s clock: `UITouch.timestamp` is the HID event's time since boot, carried
 * over by the uptime that has passed since. `at` is when the app got the event, which for a process's first touch is
 * hundreds of milliseconds later (#1296); a later touch at the same point can go down in between, and only this time
 * tells the two apart. 0 when the touch carries none.
 */
static double tfo_event_ms(id touch, double now) {
  double stamp = tfo_double(touch, "timestamp");
  if (stamp <= 0) return 0;
  return now - (clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e6 - stamp * 1000.0);
}

// ── acted: whether the app acted on a touch (P2a) ────────────────────────────

/*
 * Each touch-down's report is followed by a verdict, `touch-<seq>-end.json`: whether the app acted on the touch — a
 * control it listens to fired, an action was sent, a list selected a row, or a gesture recogniser of the app's reached
 * Ended — from the down until `TFO_ACT_GRACE_MS` after the lift. Measured on iOS 26.5 (the plan's "P2a measured"):
 * every such signal comes within 4 ms of the lift, except a single tap waiting for a double tap to fail, at 352 ms.
 *
 * `acted` is left out — unknown, never "no" — whenever "nothing fired" would not mean the app did nothing: a touch on a
 * `surface`, a drag (a pan began), a cancelled touch, a view on the responder chain that handles touches in the app's
 * own code, React Native's touch handler (it recognises every touch), a recogniser on the window that is not one of
 * UIKit's every-touch ones (it may be the app's or UIKit's), a verdict closed late on a busy main queue, an
 * app leaving the foreground, or a private method below that this iOS does not have.
 *
 * Every signal goes to every report still open: two touches under a second apart can each be credited with the
 * other's action, which errs to "acted" — a tap kept, never one dropped. Two fingers lifted far apart (not something
 * the agent sends) would close the first finger's report early; no path reaches that today.
 */
#define TFO_ACT_GRACE_MS 1000   // 352 ms measured for a double tap's single, with room for a triple and a busy queue
#define TFO_ACT_LATE_MS 150     // a close this late may have run before a signal the app had queued
#define TFO_OPEN_MAX 4
#define TFO_OPEN_LIFE_MS 10000

typedef struct {
  uint64_t seq;
  double at;            // the down report's `at`: with the seq, what names this touch to the agent
  uintptr_t touch;      // the UITouch, as an address only: compared, never messaged
  BOOL up, acted, unknown, panned;
  uint64_t heldBy;      // a later touch iOS counts as this one's repeat (a double tap): closed with it
} TFOOpen;
static TFOOpen g_open[TFO_OPEN_MAX];
static int g_open_n;
static BOOL g_hooks_on, g_hooks_whole;

static void tfo_close_seq(uint64_t seq, BOOL unknown);

static void tfo_close_at(int i, BOOL unknown) {
  TFOOpen o = g_open[i];
  g_open[i] = g_open[--g_open_n];
  NSMutableDictionary *out = [@{ @"seq": @(o.seq), @"at": @(o.at), @"bundle": g_bundle } mutableCopy];
  if (!unknown && !o.unknown && !o.panned && g_hooks_whole) out[@"acted"] = @(o.acted);
  NSString *path = [g_dir stringByAppendingFormat:@"/touch-%llu-end.json", o.seq];
  NSData *json = [NSJSONSerialization dataWithJSONObject:out options:0 error:nil];
  if (json) dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{ if (tfo_touches_on()) tfo_write_data(path, json); });
  // A double tap's first touch waited for its second: it closes with it, the second's action counted for both.
  for (int k = 0; k < g_open_n; k++) {
    if (g_open[k].heldBy == o.seq) { if (o.acted) g_open[k].acted = YES; tfo_close_seq(g_open[k].seq, unknown); k = -1; }
  }
}

static void tfo_close_seq(uint64_t seq, BOOL unknown) {
  for (int i = 0; i < g_open_n; i++) if (g_open[i].seq == seq) { tfo_close_at(i, unknown); return; }
}

static int tfo_open_index(uint64_t seq) {
  for (int i = 0; i < g_open_n; i++) if (g_open[i].seq == seq) return i;
  return -1;
}

static void tfo_mark_all(BOOL acted, BOOL unknown) {
  for (int i = 0; i < g_open_n; i++) { if (acted) g_open[i].acted = YES; if (unknown) g_open[i].unknown = YES; }
}

/** A new touch-down: older reports past their life are closed unknown, and the oldest gives way when all are taken. */
static void tfo_open(uint64_t seq, double at, uintptr_t touch, NSInteger tapCount) {
  // Rescanned from the end after each close: a close takes the touches held for it too, from anywhere in the array.
  for (int i = g_open_n - 1; i >= 0; i--) if (at - g_open[i].at > TFO_OPEN_LIFE_MS) { tfo_close_at(i, YES); i = g_open_n; }
  if (g_open_n == TFO_OPEN_MAX) {
    int oldest = 0;
    for (int i = 1; i < g_open_n; i++) if (g_open[i].at < g_open[oldest].at) oldest = i;
    tfo_close_at(oldest, YES);
  }
  // iOS counts this touch a repeat of the last (a double tap): the touches before it that already lifted wait for it,
  // since a double-tap recogniser acts only on the second and the first would otherwise close having seen nothing.
  if (tapCount >= 2) for (int i = 0; i < g_open_n; i++) if (g_open[i].up && !g_open[i].heldBy) g_open[i].heldBy = seq;
  g_open[g_open_n++] = (TFOOpen){ .seq = seq, .at = at, .touch = touch };
}

static void tfo_lifted(uintptr_t touch, BOOL cancelled) {
  for (int i = 0; i < g_open_n; i++) {
    if (g_open[i].touch != touch || g_open[i].up) continue;
    g_open[i].up = YES;
    uint64_t seq = g_open[i].seq;
    if (cancelled) { tfo_close_at(i, YES); return; }
    double due = tfo_now_ms() + TFO_ACT_GRACE_MS;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, TFO_ACT_GRACE_MS * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      int k = tfo_open_index(seq);
      if (k < 0) return;
      // Held for the repeat that followed it: closed when that one is.
      if (g_open[k].heldBy && tfo_open_index(g_open[k].heldBy) >= 0) return;
      tfo_close_at(k, tfo_now_ms() - due > TFO_ACT_LATE_MS);
    });
    return;
  }
}

/**
 * A class answers touches in the app's own code: one of these methods is defined in the app's bundle (the executable,
 * its frameworks, a debug dylib), not inherited from the system. Such a view can act on a touch with none of the
 * signals above. Cached per class: a responder chain is walked at every touch-down.
 */
static BOOL tfo_handles_touches(Class cls) {
  static NSMutableDictionary<NSValue *, NSNumber *> *cache;
  static NSString *bundlePath;
  if (!cache) { cache = [NSMutableDictionary dictionary]; bundlePath = NSBundle.mainBundle.bundlePath; }
  NSValue *key = [NSValue valueWithPointer:(__bridge const void *)cls];
  NSNumber *known = cache[key];
  if (known) return known.boolValue;
  BOOL own = NO;
  const char *sels[] = { "touchesBegan:withEvent:", "touchesMoved:withEvent:", "touchesEnded:withEvent:",
                         "touchesCancelled:withEvent:", "beginTrackingWithTouch:withEvent:",
                         "continueTrackingWithTouch:withEvent:", "endTrackingWithTouch:withEvent:" };
  for (size_t i = 0; i < sizeof sels / sizeof *sels && !own; i++) {
    Method m = class_getInstanceMethod(cls, sel_registerName(sels[i]));
    Dl_info info;
    if (m && dladdr((const void *)method_getImplementation(m), &info) && info.dli_fname) {
      own = bundlePath.length && strncmp(info.dli_fname, bundlePath.fileSystemRepresentation, strlen(bundlePath.fileSystemRepresentation)) == 0;
    }
  }
  cache[key] = @(own);
  return own;
}

static BOOL tfo_chain_handles_touches(id view) {
  // A SpriteKit view hands its touches to its scene, which is not on the responder chain: a game's own code either way.
  // A HUD button laid over the scene is taken as unknown too — a kept tap, never a dropped one.
  Class sk = NSClassFromString(@"SKView");
  for (id r = view; r; r = tfo_send(r, "nextResponder")) {
    if ((sk && [r isKindOfClass:sk]) || tfo_handles_touches(object_getClass(r))) return YES;
  }
  return NO;
}

static IMP g_set_state, g_send_actions, g_send_action, g_cv_select, g_tv_select;

/** One of UIKit's own recognisers that watch every touch: its ending says nothing about the app. */
static BOOL tfo_ambient(id g) {
  NSString *name = NSStringFromClass([g class]);
  for (NSString *prefix in @[ @"_UITouchDurationObserving", @"_UIFlexInteraction", @"_UISystemGestureGate", @"UIScrollViewDelayedTouchesBegan" ]) {
    if ([name hasPrefix:prefix]) return YES;
  }
  return NO;
}

static void tfo_set_state(id g, SEL cmd, NSInteger state) {
  ((void (*)(id, SEL, NSInteger))g_set_state)(g, cmd, state);
  if (g_open_n == 0 || (state != 1 && state != 3)) return;
  // A pan beginning makes the touch a drag: nothing a drag did is a tap's action.
  if ([g isKindOfClass:NSClassFromString(@"UIPanGestureRecognizer")]) {
    if (state == 1) for (int i = 0; i < g_open_n; i++) if (!g_open[i].up) g_open[i].panned = YES;
    return;
  }
  if (state != 3 || tfo_ambient(g)) return;
  // Any other recogniser on the window may be the app's own (a tap that closes the keyboard) or UIKit's: not "acted",
  // and not "nothing acted" either (CodeRabbit, #1168).
  if ([tfo_send(g, "view") isKindOfClass:NSClassFromString(@"UIWindow")]) { tfo_mark_all(NO, YES); return; }
  // React Native's handler recognises every touch, a tap on nothing included: it says nothing about acting.
  if ([NSStringFromClass([g class]) hasPrefix:@"RCT"]) { tfo_mark_all(NO, YES); return; }
  tfo_mark_all(YES, NO);
}

static void tfo_send_actions(id control, SEL cmd, NSUInteger events, id event) {
  ((void (*)(id, SEL, NSUInteger, id))g_send_actions)(control, cmd, events, event);
  // An event the app listens for on this control: touch-down included, for a control that acts on it.
  if (g_open_n && (events & (NSUInteger)tfo_int(control, "allControlEvents"))) tfo_mark_all(YES, NO);
}

static BOOL tfo_send_action(id app, SEL cmd, SEL action, id target, id sender, id event) {
  BOOL sent = ((BOOL (*)(id, SEL, SEL, id, id, id))g_send_action)(app, cmd, action, target, sender, event);
  // The observer's own first-responder probe (a field read) is not the app acting.
  if (g_open_n && action != sel_registerName("tapflow_captureFirstResponder:")) tfo_mark_all(YES, NO);
  return sent;
}

static void tfo_cv_select(id cv, SEL cmd, id path) {
  ((void (*)(id, SEL, id))g_cv_select)(cv, cmd, path);
  if (g_open_n) tfo_mark_all(YES, NO);
}

static void tfo_tv_select(id tv, SEL cmd, id path) {
  ((void (*)(id, SEL, id))g_tv_select)(tv, cmd, path);
  if (g_open_n) tfo_mark_all(YES, NO);
}

static IMP tfo_hook(NSString *cls, const char *sel, IMP imp) {
  Method m = class_getInstanceMethod(NSClassFromString(cls), sel_registerName(sel));
  return m ? method_setImplementation(m, imp) : NULL;
}

/**
 * Installed the first time a touch arrives while the agent records, never for an app nobody records: until then no
 * UIKit method is replaced. Each replacement calls the one it replaced, so another SDK's wrapper still chains. Five
 * private or semi-private methods; if this iOS lacks any, no verdict is written at all — a missing hook would read as
 * "the app did nothing".
 */
static void tfo_install_act_hooks(void) {
  if (g_hooks_on) return;
  g_hooks_on = YES;
  g_set_state = tfo_hook(@"UIGestureRecognizer", "setState:", (IMP)tfo_set_state);
  g_send_actions = tfo_hook(@"UIControl", "_sendActionsForEvents:withEvent:", (IMP)tfo_send_actions);
  g_send_action = tfo_hook(@"UIApplication", "sendAction:to:from:forEvent:", (IMP)tfo_send_action);
  g_cv_select = tfo_hook(@"UICollectionView", "_userSelectItemAtIndexPath:", (IMP)tfo_cv_select);
  g_tv_select = tfo_hook(@"UITableView", "_userSelectRowAtPendingSelectionIndexPath:", (IMP)tfo_tv_select);
  g_hooks_whole = g_set_state && g_send_actions && g_send_action && g_cv_select && g_tv_select;
  // An app leaving the foreground (a link out, a share sheet) is suspended before a verdict's timer: closed now,
  // unknown unless the app already acted.
  [NSNotificationCenter.defaultCenter addObserverForName:@"UIApplicationWillResignActiveNotification" object:nil
                                                   queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *n) {
    while (g_open_n) { BOOL acted = g_open[0].acted; tfo_close_at(0, !acted); }
  }];
}

static NSString *tfo_surface(id window, id view) {
  NSString *w = NSStringFromClass([window class]);
  if ([w containsString:@"Keyboard"] || [w containsString:@"TextEffects"]) return @"keyboard";
  if ([NSStringFromClass([view class]) hasPrefix:@"Flutter"]) return @"flutter";
  // The view a touch lands on inside a web view is a plain UIView under WKContentView (iOS 26.5, measured), so the
  // views it sits in are asked too — for the web content only: a native view the app put in the web view's scroll view
  // is the app's, and named as such.
  Class content = NSClassFromString(@"WKContentView");
  for (id v = view; v && v != window; v = tfo_send(v, "superview")) {
    NSString *name = NSStringFromClass([v class]);
    // Reached the scroll view or the web view before any web content: a view of the app's own, laid over the page.
    if ([name isEqualToString:@"WKScrollView"] || [v isKindOfClass:NSClassFromString(@"WKWebView")]) return nil;
    if ((content && [v isKindOfClass:content]) || [name hasPrefix:@"WK"]) return @"web";
  }
  return nil;
}

static BOOL tfo_text_input(id e) {
  if ([e isKindOfClass:NSClassFromString(@"UITextField")] || [e isKindOfClass:NSClassFromString(@"UITextView")]) return YES;
  // UIAccessibilityTraitSearchField, and the trait a text field's element carries (1 << 18, measured on iOS 26.5).
  NSInteger traits = tfo_int(e, "accessibilityTraits");
  return (traits & (1 << 10)) || (traits & (1 << 18));
}

/** An accessibility element as the tree names one: identifier, label (not for a text input), traits, frame in the window. */
static NSDictionary *tfo_element(id e, id window) {
  if (!e) return nil;
  NSMutableDictionary *d = [NSMutableDictionary dictionary];
  NSString *ident = tfo_send(e, "accessibilityIdentifier");
  if ([ident isKindOfClass:NSString.class] && ident.length) d[@"identifier"] = ident;
  BOOL text = tfo_text_input(e);
  if (!text) {
    NSString *label = tfo_send(e, "accessibilityLabel");
    if ([label isKindOfClass:NSString.class] && label.length) d[@"label"] = label;
  }
  d[@"traits"] = @(tfo_int(e, "accessibilityTraits"));
  if (text) d[@"input"] = @YES;
  // `accessibilityFrame` is in screen coordinates; the tree's frames are the window's, normalised.
  TFORect f = tfo_rect(e, "accessibilityFrame");
  TFORect wb = tfo_rect(window, "bounds");
  SEL convert = sel_registerName("convertRect:fromWindow:");
  if ([window respondsToSelector:convert]) f = ((TFORect (*)(id, SEL, TFORect, id))objc_msgSend)(window, convert, f, nil);
  if (wb.w > 0 && wb.h > 0) d[@"frame"] = @{ @"x": @(f.x / wb.w), @"y": @(f.y / wb.h), @"width": @(f.w / wb.w), @"height": @(f.h / wb.h) };
  return d;
}

static void tfo_touch_answer(uint64_t seq, id window, id view, TFOPoint fixed, TFOPoint inWindow, BOOL moving, double at, double down, NSInteger tapCount, NSNumber *on) {
  NSMutableDictionary *out = [@{
    @"seq": @(seq), @"at": @(at), @"down": @(down), @"bundle": g_bundle, @"moving": @(moving), @"tapCount": @(tapCount),
    @"point": @{ @"x": @(fixed.x), @"y": @(fixed.y) }, @"windowPoint": @{ @"x": @(inWindow.x), @"y": @(inWindow.y) },
  } mutableCopy];
  NSString *surface = tfo_surface(window, view);
  int open = tfo_open_index(seq);
  // Nothing is said of a touch on a surface, and nothing can be said of one the app's own code may have handled.
  if (open >= 0 && (surface || tfo_chain_handles_touches(view))) g_open[open].unknown = YES;
  if (surface) {
    out[@"surface"] = surface;
  } else {
    TFORect wb = tfo_rect(window, "bounds");
    TFOPoint p = { inWindow.x * wb.w, inWindow.y * wb.h };
    SEL hit = sel_registerName("accessibilityHitTest:withEvent:");   // iOS 18+
    // This runs after the touch-down was delivered: an app that changes screen on touch-down (rather than on lift) has
    // put another view under the point, and its element is not what the person touched. The view UIKit hit before
    // delivery is the touch's own; a different one now names nothing rather than the wrong thing (CodeRabbit, #1166).
    id under = ((id (*)(id, SEL, TFOPoint, id))objc_msgSend)(window, sel_registerName("hitTest:withEvent:"), p, nil);
    BOOL same = !view || under == view;
    id e = same && [window respondsToSelector:hit] ? ((id (*)(id, SEL, TFOPoint, id))objc_msgSend)(window, hit, p, nil) : nil;
    NSDictionary *element = tfo_element(e, window);
    if (element) out[@"element"] = element;
    // The nearest container marked a button: a grid cell rather than its subtitle (measured: "Daytime, Salty").
    id b = e;
    for (int depth = 0; b && depth < 12; depth++) {
      if (tfo_int(b, "accessibilityTraits") & 1) break;   // UIAccessibilityTraitButton
      b = tfo_send(b, "accessibilityContainer");
    }
    // Only a container that is a button: a walk that ran out of depth found none.
    NSDictionary *button = b && b != e && (tfo_int(b, "accessibilityTraits") & 1) ? tfo_element(b, window) : nil;
    // A container over a text input (a row of a label and a field, combined) can carry the field's text in its label:
    // named by its identifier only, as the input is.
    if (button && tfo_text_input(e)) button = button[@"identifier"] ? @{ @"identifier": button[@"identifier"], @"traits": button[@"traits"] } : nil;
    if (button) out[@"button"] = button;
    if (on) out[@"on"] = on;
  }
  // Serialised here, written off the main queue (0.3–0.8 ms measured): only bytes cross, nothing the app may still change.
  NSString *path = [g_dir stringByAppendingFormat:@"/touch-%llu.json", seq];
  NSData *json = [NSJSONSerialization dataWithJSONObject:out options:0 error:nil];
  // Checked again where it is written: a write still queued when the agent stopped the reports and swept them would
  // leave this one, naming what a person touched, with nothing to sweep it (CodeRabbit, #1166).
  if (json) dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{ if (tfo_touches_on()) tfo_write_data(path, json); });
}

/**
 * The first accessibility hit test on a screen costs 10–30 ms (SwiftUI builds its nodes then), later ones 3–5 ms
 * (measured on iOS 26.5, Food Truck). So a hit test is run once the screen has had time to settle — 0.7 s after a touch
 * lifts, or after the app becomes active — when nothing is moving and nobody sees the main queue busy, and the one at
 * the next touch-down finds the nodes built: under 5.5 ms per tap measured, against up to 15 ms without. A touch in the
 * meantime cancels it; that touch warms nothing it needs.
 */
static uint64_t g_warm_gen;
static void tfo_warm_later(id window) {
  if (!window) return;
  uint64_t gen = ++g_warm_gen;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 700 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
    if (gen != g_warm_gen || !tfo_touches_on()) return;
    TFORect wb = tfo_rect(window, "bounds");
    // A fling's glide runs 1–3 s: while a list under the centre still moves, wait again rather than cost a frame in it.
    id centre = ((id (*)(id, SEL, TFOPoint, id))objc_msgSend)(window, sel_registerName("hitTest:withEvent:"), (TFOPoint){ wb.w / 2, wb.h / 2 }, nil);
    Class scroll = NSClassFromString(@"UIScrollView");
    for (id v = centre; v; v = tfo_send(v, "superview")) {
      if ([v isKindOfClass:scroll] && (tfo_bool(v, "isDecelerating") || tfo_bool(v, "_isBouncing"))) { tfo_warm_later(window); return; }
    }
    SEL hit = sel_registerName("accessibilityHitTest:withEvent:");
    if ([window respondsToSelector:hit]) (void)((id (*)(id, SEL, TFOPoint, id))objc_msgSend)(window, hit, (TFOPoint){ wb.w / 2, wb.h / 2 }, nil);
  });
}

// ── a switch the finger is on (#1537) ────────────────────────────────────────

/*
 * `UISwitch` flips only when its own long-press recogniser (on `UISwitchModernVisualElement`) began before the finger
 * lifted. The agent lifts after 50 ms, and an app whose main thread is busy begins it later: the touch is delivered, and
 * nothing flips. Measured on iOS 26.5, 51 touches: every one lifted after it began flipped, none lifted before did. So a
 * touch-down on an enabled switch is written to `switch` before it is delivered, and again once the recogniser began,
 * and the agent lifts then (`AppObserver.awaitSwitch`). Only when, never which switch.
 *
 * An app that busy may not have got the touch-down when the agent would lift, so the agent asks (`lift`: a nonce, the
 * bundle, when the finger went down) and is answered once that touch has come, or once the main queue has turned a few
 * times without it: a touch on a system alert never comes here.
 */
#define TFO_SWITCH_POLL_MS 4
#define TFO_SWITCH_WATCH_MS 3000   // past the agent's own expiry

static double g_last_down;   // the last touch-down this app got, by the event's own time
#define TFO_LIFT_TURNS 3
#define TFO_LIFT_TURN_MS 8
#define TFO_DOWN_SLACK_MS 10   // `SWITCH_DOWN_SLACK_MS` in AppObserver.ts

static void tfo_lift_answer(NSString *nonce, double down, int turns) {
  if (g_last_down < down - TFO_DOWN_SLACK_MS && turns > 0) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, TFO_LIFT_TURN_MS * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ tfo_lift_answer(nonce, down, turns - 1); });
    return;
  }
  tfo_write([g_dir stringByAppendingFormat:@"/%@.json", nonce], @{ @"nonce": nonce, @"bundle": g_bundle });
}

/** The `lift` request, when it is this app's and not answered yet. On the main queue. */
static void tfo_lift_request(void) {
  static uint64_t last;
  NSString *text = [NSString stringWithContentsOfFile:[g_dir stringByAppendingPathComponent:@"lift"] encoding:NSUTF8StringEncoding error:nil];
  NSArray<NSString *> *lines = [text componentsSeparatedByString:@"\n"];
  if (lines.count != 3 || ![lines[1] isEqualToString:g_bundle]) return;
  uint64_t nonce = strtoull(lines[0].UTF8String ?: "0", NULL, 10);
  if (nonce == 0 || nonce == last) return;
  last = nonce;
  tfo_lift_answer([NSString stringWithFormat:@"%llu", nonce], lines[2].doubleValue, TFO_LIFT_TURNS);
}

static void tfo_switch_write(double down, BOOL held) {
  tfo_write([g_dir stringByAppendingPathComponent:@"switch"], @{ @"down": @(down), @"held": @(held) });
}

static void tfo_switch_watch(id touch, id recogniser, double down, int left) {
  if (tfo_int(recogniser, "state") != 0) { tfo_switch_write(down, YES); return; }   // UIGestureRecognizerStatePossible
  if (left <= 0 || tfo_int(touch, "phase") >= 3) return;                            // lifted or cancelled
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, TFO_SWITCH_POLL_MS * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
    tfo_switch_watch(touch, recogniser, down, left - 1);
  });
}

/** The recogniser a touch must begin for the enabled switch it is on to flip, or nil. */
static id tfo_switch_recogniser(id touch) {
  Class press = NSClassFromString(@"UILongPressGestureRecognizer"), sw = NSClassFromString(@"UISwitch");
  if (!press || !sw) return nil;
  for (id g in tfo_send(touch, "gestureRecognizers")) {
    if (![g isKindOfClass:press]) continue;
    id view = tfo_send(g, "view");
    if (![NSStringFromClass([view class]) hasPrefix:@"UISwitch"]) continue;
    for (id v = view; v; v = tfo_send(v, "superview")) if ([v isKindOfClass:sw]) return tfo_bool(v, "isEnabled") ? g : nil;
  }
  return nil;
}

/**
 * Whether the switch under a touch is on, or nil when the view it hit is in none, or in a disabled one, which the touch
 * does not flip. `UISwitch.isOn`, not the accessibility
 * value: SwiftUI's element for a `Toggle` is its whole row and carries the value there too, where a tap changes nothing
 * (measured on iOS 26.4; the switch itself, 22 of 22 right). Read before the event is delivered, with or without app
 * accessibility.
 */
static NSNumber *tfo_switch_on(id view) {
  Class sw = NSClassFromString(@"UISwitch");
  if (!sw) return nil;
  for (id v = view; v; v = tfo_send(v, "superview")) if ([v isKindOfClass:sw]) return tfo_bool(v, "isEnabled") ? @(tfo_bool(v, "isOn")) : nil;
  return nil;
}

static void tfo_switch_down(id event) {
  for (id t in tfo_send(event, "allTouches")) {
    if (tfo_int(t, "phase") != 0) continue;   // UITouchPhaseBegan
    double down = tfo_event_ms(t, tfo_now_ms());
    if (down <= 0) continue;
    id g = tfo_switch_recogniser(t);
    if (g) tfo_switch_write(down, NO);
    g_last_down = down;
    if (!g) continue;
    dispatch_async(dispatch_get_main_queue(), ^{ tfo_switch_watch(t, g, down, TFO_SWITCH_WATCH_MS / TFO_SWITCH_POLL_MS); });
    return;
  }
}

/**
 * `-[UIApplication sendEvent:]`, wrapped: what was moving is read before the event is delivered (the touch stops the
 * scroll), what was hit after (on the next turn of the main queue, so delivery waits for nothing: the hit test costs
 * 1–14 ms, measured). The original implementation is kept and called, so another SDK's wrapper still chains.
 */
static void tfo_send_event(id app, SEL cmd, id event) {
  // The agent's marker key (#1404): the insert waiting in the directory is applied now, after every key the agent sent
  // before it, which the HID channel delivers in order (a ⌘A sent just before is handled first). Never passed on.
  // By its presses, not its type: a hardware key's event reads type 4 here, not UIEventTypePresses (3), measured on
  // iOS 26.5. A touch event has no `allPresses`.
  // Only presses that changed count (UIPressPhaseBegan 0, Ended 3, Cancelled 4): a held key rides along unchanged in
  // `allPresses`, and is passed on with the event only when every changing press is the marker.
  {
    BOOL marker = NO, other = NO, began = NO;
    for (id press in tfo_send(event, "allPresses")) {
      NSInteger phase = tfo_int(press, "phase");
      if (phase != 0 && phase != 3 && phase != 4) continue;
      if (tfo_int(tfo_send(press, "key"), "keyCode") != TFO_INSERT_MARKER) { other = YES; continue; }
      marker = YES;
      if (phase == 0) began = YES;
    }
    if (marker && began) {
      // When the marker went down, on the wall clock (the event's time is since boot): a request written after it is the
      // next type's, which its own marker will apply (a late marker would otherwise type it, out of order).
      double stamp = tfo_double(event, "timestamp");
      double since = stamp > 0 ? NSProcessInfo.processInfo.systemUptime - stamp : 0;
      tfo_after_keys(tfo_now_ms() / 1000.0 - (since > 0 ? since : 0));
    }
    // A key changing with the marker (a person's, from the dashboard, inside the marker's hold) passes the event on with
    // the marker in it; F20 types nothing, and its other half is swallowed alone.
    if (marker && !other) return;
  }
  NSMutableArray *began = nil;
  BOOL recording = g_dir && tfo_touches_on();
  // Reports left open when recording stopped are dropped: their touches may never end where this can see them.
  if (!recording) g_open_n = 0;
  if (recording) {
    tfo_install_act_hooks();
    for (id t in tfo_send(event, "allTouches")) {
      NSInteger phase = tfo_int(t, "phase");
      // UITouchPhaseEnded: the screen it leaves — the app's key window, since a key's touch ends in the keyboard's.
      if (phase == 3) tfo_warm_later(tfo_key_window());
      // Ended or cancelled: the verdict's window starts (a cancel closes it unknown).
      if (phase == 3 || phase == 4) tfo_lifted((uintptr_t)(__bridge void *)t, phase == 4);
      if (phase != 0) continue;   // UITouchPhaseBegan
      g_warm_gen++;               // a warm-up still pending would run in this touch's frames
      // Two at most: a hit test costs up to 14 ms on the main queue, and the agent never sends more than two fingers.
      if (began.count >= 2) break;
      id window = tfo_send(t, "window"), view = tfo_send(t, "view");
      if (!window) continue;
      TFOPoint p = ((TFOPoint (*)(id, SEL, id))objc_msgSend)(t, sel_registerName("locationInView:"), window);
      BOOL moving = NO;
      Class scroll = NSClassFromString(@"UIScrollView");
      for (id v = view; v && !moving; v = tfo_send(v, "superview")) {
        if ([v isKindOfClass:scroll] && (tfo_bool(v, "isDecelerating") || tfo_bool(v, "_isBouncing"))) moving = YES;
      }
      // The point in the device's portrait space, which the agent's touch was sent in, normalised.
      id screen = tfo_send(window, "screen");
      id fixedSpace = tfo_send(screen, "fixedCoordinateSpace");
      TFOPoint f = p;
      SEL conv = sel_registerName("convertPoint:toCoordinateSpace:");
      if (fixedSpace && [window respondsToSelector:conv]) f = ((TFOPoint (*)(id, SEL, TFOPoint, id))objc_msgSend)(window, conv, p, fixedSpace);
      TFORect fb = tfo_rect(fixedSpace, "bounds"), wb = tfo_rect(window, "bounds");
      if (fb.w <= 0 || fb.h <= 0 || wb.w <= 0 || wb.h <= 0) continue;
      if (!began) began = [NSMutableArray array];
      // Numbered and opened now, before the event is delivered: what the delivery sets off is this touch's.
      uint64_t seq = ++g_touch_seq;
      double at = tfo_now_ms();
      double down = tfo_event_ms(t, at);
      NSInteger tapCount = tfo_int(t, "tapCount");
      tfo_open(seq, at, (uintptr_t)(__bridge void *)t, tapCount);
      id on = tfo_switch_on(view) ?: (id)NSNull.null;
      [began addObject:@[ @(seq), window, view ?: NSNull.null, @(f.x / fb.w), @(f.y / fb.h), @(p.x / wb.w), @(p.y / wb.h), @(moving), @(at), @(tapCount), @(down), on ]];
    }
  }
  if (g_dir) tfo_switch_down(event);
  ((void (*)(id, SEL, id))g_send_event)(app, cmd, event);
  for (NSArray *b in began) {
    dispatch_async(dispatch_get_main_queue(), ^{
      tfo_touch_answer([b[0] unsignedLongLongValue], b[1], b[2] == NSNull.null ? nil : b[2], (TFOPoint){ [b[3] doubleValue], [b[4] doubleValue] },
                       (TFOPoint){ [b[5] doubleValue], [b[6] doubleValue] }, [b[7] boolValue], [b[8] doubleValue], [b[10] doubleValue], [b[9] integerValue], b[11] == NSNull.null ? nil : b[11]);
    });
  }
}

/** Wrapped once UIKit is loaded: an inserted library's constructor can run before the app's frameworks are. */
static void tfo_wrap_send_event(void) {
  Method m = class_getInstanceMethod(NSClassFromString(@"UIApplication"), sel_registerName("sendEvent:"));
  if (m && !g_send_event) g_send_event = method_setImplementation(m, (IMP)tfo_send_event);
}

// ── gate and setup ───────────────────────────────────────────────────────────

/**
 * The app `TAPFLOW_OBSERVE_BUNDLE` names, on a simulator with a udid, and nothing else. The same refusals as
 * network-hook.m's gate: a bundle id carrying an embedded NUL would compare equal byte-wise to one nobody named, and
 * a path that does not fit is refused rather than truncated.
 */
static BOOL tfo_should_activate(const char *udid) {
  const char *target = getenv("TAPFLOW_OBSERVE_BUNDLE");
  if (udid == NULL || *udid == '\0' || target == NULL || *target == '\0') return NO;
  if (strlen(udid) > 64) return NO;
  // No Objective-C before the answer: every process runs this before `main`, with no autorelease pool, and a daemon
  // aborts on `NSBundle`'s (`tf_main_bundle_id`, `tf_exe_in_app_bundle_decision`).
  char me[256];
  if (!tf_main_bundle_id(me, sizeof me)) return NO;
  return strcmp(me, target) == 0;
}

// ── insert: typing from inside the app (#1404) ───────────────────────────────

/*
 * The agent types by asking this observer to insert the text into the focused field, instead of writing the pasteboard
 * and sending ⌘V: no paste authorization (#1398), no pasteboard holding the text, a field that refuses paste typed into
 * all the same, and the result seen where it happened. A request is `insert.<bundle>.<nonce>` (JSON: text, replace),
 * claimed by renaming it to `claimed.<bundle>.<nonce>` before anything is done, so the agent's take-back (an unlink of
 * the request name) and this claim cannot both win: a request is applied at most once, and one taken back never.
 * Answered as `<nonce>.json` with `insert: {result, landed}` and **never the text or the field's value**.
 *
 * As a paste does: a marked text (an input method's composition) is committed first, and the delegate is asked with
 * the selection and the whole text before anything changes (measured on iOS 26.5: `insertText:` alone skips
 * `shouldChangeCharactersIn`, and a delegate's length limit let eight characters into a four-character field). iOS 26's
 * plural form is asked first: a delegate written against it may not implement the singular one.
 */

// Implemented in the app's own bundle, not inherited from UIKit (the test `tfo_handles_touches` makes for touches).
static BOOL tfo_own_method(Class cls, const char *name) {
  Method m = class_getInstanceMethod(cls, sel_registerName(name));
  NSString *bundlePath = NSBundle.mainBundle.bundlePath;
  Dl_info info;
  if (!m || !bundlePath.length || !dladdr((const void *)method_getImplementation(m), &info) || !info.dli_fname) return NO;
  return strncmp(info.dli_fname, bundlePath.fileSystemRepresentation, strlen(bundlePath.fileSystemRepresentation)) == 0;
}

static NSInteger tfo_offset(id r, id from, id to) {
  SEL s = sel_registerName("offsetFromPosition:toPosition:");
  if (!from || !to || ![r respondsToSelector:s]) return -1;
  return ((NSInteger (*)(id, SEL, id, id))objc_msgSend)(r, s, from, to);
}

static BOOL tfo_ask_delegate(id r, BOOL isField, NSRange range, NSString *text) {
  id d = tfo_send(r, "delegate");
  if (!d) return YES;
  const char *plural = isField ? "textField:shouldChangeCharactersInRanges:replacementString:"
                               : "textView:shouldChangeTextInRanges:replacementText:";
  const char *single = isField ? "textField:shouldChangeCharactersInRange:replacementString:"
                               : "textView:shouldChangeTextInRange:replacementText:";
  SEL ps = sel_registerName(plural), ss = sel_registerName(single);
  if ([d respondsToSelector:ps]) {
    return ((BOOL (*)(id, SEL, id, id, id))objc_msgSend)(d, ps, r, @[[NSValue valueWithRange:range]], text);
  }
  if ([d respondsToSelector:ss]) return ((BOOL (*)(id, SEL, id, NSRange, id))objc_msgSend)(d, ss, r, range, text);
  return YES;
}

/** Insert `text` into the focused field; `result` and `landed` as the answer carries them. */
static NSDictionary *tfo_insert(NSString *text, BOOL replace) {
  if (!tfo_active()) return @{ @"result": @"unsupported" };
  id r = tfo_focused(tfo_key_window());
  if (!tfo_is_text(r)) return @{ @"result": @"unsupported" };
  // A field that cleans what is pasted in its own `paste:` gets the paste, not this: the result would differ from a
  // person's. Its own `canPerformAction:` does not count (an OTP field's, the reason this path exists).
  if (tfo_own_method(object_getClass(r), "paste:")) return @{ @"result": @"unsupported" };
  BOOL isField = [r isKindOfClass:NSClassFromString(@"UITextField")];
  // An input method's composition in progress goes to the paste, which commits it first. `unmarkText` here does not:
  // the keyboard keeps composing, and keys typed before the text came after it (Korean keyboard, iOS 26.5: KeyA KeyB,
  // `x`, KeyC gave `x뮻`; pasted, `뮤xㅊ`).
  if (tfo_send(r, "markedTextRange")) return @{ @"result": @"unsupported" };
  // The keyboard is told the text and selection change under it, as it is for a paste: a Korean keyboard keeps its
  // composition outside the field's marked text, and the next letter replaced the character before the caret — the
  // inserted text (`뮤`, `x`, KeyC gave `뮤뮻`; iOS 26.5).
  id keyboard = tfo_send(r, "inputDelegate");
  void (^tell)(const char *) = ^(const char *sel) {
    SEL s = sel_registerName(sel);
    if ([keyboard respondsToSelector:s]) ((void (*)(id, SEL, id))objc_msgSend)(keyboard, s, r);
  };
  tell("selectionWillChange:");
  tell("textWillChange:");
  id begin = tfo_send(r, "beginningOfDocument"), end = tfo_send(r, "endOfDocument");
  SEL rangeSel = sel_registerName("textRangeFromPosition:toPosition:");
  if (replace && begin && end && [r respondsToSelector:rangeSel]) {
    id all = ((id (*)(id, SEL, id, id))objc_msgSend)(r, rangeSel, begin, end);
    if (all) ((void (*)(id, SEL, id))objc_msgSend)(r, sel_registerName("setSelectedTextRange:"), all);
  }
  NSString *before = tfo_send(r, "text");
  if (![before isKindOfClass:NSString.class]) before = @"";
  id selection = tfo_send(r, "selectedTextRange");
  NSInteger loc = tfo_offset(r, begin, tfo_send(selection, "start"));
  NSInteger stop = tfo_offset(r, begin, tfo_send(selection, "end"));
  if (loc < 0 || stop < loc || (NSUInteger)stop > before.length) { loc = (NSInteger)before.length; stop = loc; }
  NSRange range = NSMakeRange((NSUInteger)loc, (NSUInteger)(stop - loc));
  // Counted while the call runs: an app that acts on the text and clears the field (an OTP that submits itself) shows
  // no change afterwards, though the text was taken.
  NSString *name = isField ? @"UITextFieldTextDidChangeNotification" : @"UITextViewTextDidChangeNotification";
  __block int changes = 0;
  id token = [NSNotificationCenter.defaultCenter addObserverForName:name object:r queue:nil
                                                         usingBlock:^(NSNotification *n) { changes++; }];
  BOOL allowed = tfo_ask_delegate(r, isField, range, text);
  if (allowed) ((void (*)(id, SEL, id))objc_msgSend)(r, sel_registerName("insertText:"), text);
  [NSNotificationCenter.defaultCenter removeObserver:token];
  tell("textDidChange:");
  tell("selectionDidChange:");
  NSString *after = tfo_send(r, "text");
  if (![after isKindOfClass:NSString.class]) after = @"";
  BOOL moved = changes > 0 || ![after isEqualToString:before];
  // A delegate that said no can have put the text in itself (a formatter that sets `text` and returns NO, as a paste
  // lets it): changed is taken, unchanged is refused.
  if (!allowed) return moved ? @{ @"result": @"inserted", @"landed": @"changed" } : @{ @"result": @"refused" };
  NSString *predicted = [before stringByReplacingCharactersInRange:range withString:text];
  NSString *landed = [after isEqualToString:predicted] ? @"exact" : moved ? @"changed" : @"unchanged";
  return @{ @"result": @"inserted", @"landed": landed };
}

/**
 * Apply the inserts once the keys before the marker have become text. A key reaches `sendEvent:` first and is turned
 * into text later, by the keyboard's task queue: applied at the marker's event, the text went in before the letters a
 * Korean keyboard was still composing from the keys sent just before it (`KeyA KeyB`, `x`, `KeyC` gave `x뮻`; pasted,
 * `뮤xㅊ`; iOS 26.5). Behind that queue it is applied after them. Without the queue (another iOS), nothing is inserted
 * and the agent pastes, which the same queue orders.
 */
static void tfo_after_keys(double markerAt) {
  id impl = tfo_send((id)NSClassFromString(@"UIKeyboardImpl"), "activeInstance");
  id queue = tfo_send(impl, "taskQueue");
  SEL add = sel_registerName("addTask:"), done = sel_registerName("returnExecutionToParent");
  // Both halves or neither: a task that cannot hand execution back would stop the app's keyboard for good.
  Class context = NSClassFromString(@"UIKeyboardTaskExecutionContext");
  if (!queue || ![queue respondsToSelector:add] || ![context instancesRespondToSelector:done]) {
    tfo_take_inserts(markerAt, NO);
    return;
  }
  void (^task)(id) = ^(id ctx) {
    tfo_take_inserts(markerAt, YES);
    ((void (*)(id, SEL))objc_msgSend)(ctx, done);
  };
  ((void (*)(id, SEL, id))objc_msgSend)(queue, add, task);
}

/** The insert requests for this app in the directory, claimed and applied in turn, when the agent's marker key arrives
 *  (`tfo_send_event`). On the main queue, where UIKit is. */
static void tfo_take_inserts(double markerAt, BOOL ordered) {
  NSString *prefix = [NSString stringWithFormat:@"insert.%@.", g_bundle];
  NSCharacterSet *notDigit = NSCharacterSet.decimalDigitCharacterSet.invertedSet;
  for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:g_dir error:nil]) {
    if (![name hasPrefix:prefix]) continue;
    NSString *digits = [name substringFromIndex:prefix.length];
    // Digits only: `insert.com.x.2.<nonce>` is another app's (`com.x.2`), not this one's nonce `2.<nonce>`.
    if (!digits.length || [digits rangeOfCharacterFromSet:notDigit].location != NSNotFound) continue;
    uint64_t nonce = strtoull(digits.UTF8String, NULL, 10);
    if (nonce == 0) continue;
    NSString *from = [g_dir stringByAppendingPathComponent:name];
    // Left alone, not claimed: the agent's take-back or its sweep removes it. A crashed agent's request would otherwise
    // be typed into whatever field has focus at the next marker.
    struct stat st;
    if (lstat(from.fileSystemRepresentation, &st) != 0 || !S_ISREG(st.st_mode)) continue;
    if (st.st_mtimespec.tv_sec < g_started || time(NULL) - st.st_mtimespec.tv_sec > TFO_INSERT_MAX_AGE_S) continue;
    // Written after this marker went down (a quarter second's slack for the two clocks' rounding): not its request.
    if (st.st_mtimespec.tv_sec + st.st_mtimespec.tv_nsec / 1e9 > markerAt + 0.25) continue;
    NSString *claimed = [g_dir stringByAppendingFormat:@"/claimed.%@.%@", g_bundle, digits];
    if (rename(from.fileSystemRepresentation, claimed.fileSystemRepresentation) != 0) continue;   // taken back
    NSData *data = [NSData dataWithContentsOfFile:claimed];
    unlink(claimed.fileSystemRepresentation);   // it holds the text, a secret's too
    NSDictionary *req = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    NSString *text = [req isKindOfClass:NSDictionary.class] ? req[@"text"] : nil;
    // Not ordered after the keys sent before it (no keyboard task queue to wait behind): pasted instead, which is.
    NSDictionary *outcome = ordered && [text isKindOfClass:NSString.class] && text.length
      ? tfo_insert(text, [req[@"replace"] isEqual:@YES]) : @{ @"result": @"unsupported" };
    tfo_write([g_dir stringByAppendingFormat:@"/%llu.json", nonce], @{
      @"nonce": digits, @"bundle": g_bundle, @"pid": @(getpid()), @"insert": outcome,
    });
  }
}

__attribute__((constructor))
static void tfo_install(void) {
  const char *udid = getenv("SIMULATOR_UDID");
  if (!tfo_should_activate(udid)) return;   // every other process in the simulator stops here
  g_bundle = NSBundle.mainBundle.bundleIdentifier;
  g_started = time(NULL);
  g_dir = [NSString stringWithFormat:@"/tmp/tapflow-observe-%s", udid];
  // The agent makes the directory 0700 before it asks; one that is missing, or a symlink, gets no answers.
  struct stat st;
  if (lstat(g_dir.fileSystemRepresentation, &st) != 0 || !S_ISDIR(st.st_mode)) {
    if (mkdir(g_dir.fileSystemRepresentation, 0700) != 0) return;
  }
  // A new process is in front: a marker a previous one left (killed while in the background) is not about it.
  tfo_mark_background(NO);
  // This process carries an observer: `started.<pid>`, naming its bundle. The agent inserts into an app that does not
  // answer only when the pid its launch returned has one — a process started before the app was named (opened from the
  // home screen, then launched again, which returns the same pid) has none, and is typed by the paste (CodeRabbit).
  {
    NSString *started = [g_dir stringByAppendingPathComponent:[NSString stringWithFormat:@"started.%d", getpid()]];
    NSData *body = [g_bundle dataUsingEncoding:NSUTF8StringEncoding];
    int fd = open(started.fileSystemRepresentation, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW, 0600);
    if (fd >= 0) { (void)write(fd, body.bytes, body.length); close(fd); }
  }
  NSNotificationCenter *nc = NSNotificationCenter.defaultCenter;
  NSOperationQueue *main = NSOperationQueue.mainQueue;
  // The UIKit constants' string values: naming the constants would be a UIKit data symbol bound at load.
  void (^frame)(NSNotification *) = ^(NSNotification *n) {
    NSValue *end = n.userInfo[@"UIKeyboardFrameEndUserInfoKey"];
    if (end) { g_keyboard = tfo_rect_of(end); g_have_keyboard = YES; }
    // Where the keyboard is or is on its way between, for reach: the union of where it starts and ends.
    TFORect a = tfo_rect_of(n.userInfo[@"UIKeyboardFrameBeginUserInfoKey"]), b = tfo_rect_of(end);
    BOOL ha = a.w > 0 && a.h > 0, hb = b.w > 0 && b.h > 0;
    if (ha && hb) {
      double x1 = fmin(a.x, b.x), y1 = fmin(a.y, b.y);
      g_kb_zone = (TFORect){x1, y1, fmax(a.x + a.w, b.x + b.w) - x1, fmax(a.y + a.h, b.y + b.h) - y1};
    } else if (ha || hb) {
      g_kb_zone = ha ? a : b;
    }
  };
  for (NSString *name in @[@"UIKeyboardWillChangeFrameNotification", @"UIKeyboardWillShowNotification", @"UIKeyboardDidShowNotification"]) {
    [nc addObserverForName:name object:nil queue:main usingBlock:^(NSNotification *n) {
      frame(n);
      g_keyboard_down = NO;
      g_kb_zone_on = YES;
      // No end frame (a floating or undocked keyboard): it may be anywhere, so every point is the runner's.
      TFORect e = tfo_rect_of(n.userInfo[@"UIKeyboardFrameEndUserInfoKey"]);
      if (!(e.w > 0 && e.h > 0)) g_kb_zone = (TFORect){-1e9, -1e9, 2e9, 2e9};
    }];
  }
  for (NSString *name in @[@"UIKeyboardWillHideNotification", @"UIKeyboardDidHideNotification"]) {
    [nc addObserverForName:name object:nil queue:main usingBlock:^(NSNotification *n) { frame(n); g_keyboard_down = YES; }];
  }
  // WillHide comes as the keyboard starts to leave, still on the screen for its animation: reach treats it as there until
  // it has gone.
  [nc addObserverForName:@"UIKeyboardDidHideNotification" object:nil queue:main usingBlock:^(NSNotification *n) { g_kb_zone_on = NO; }];
  [nc addObserverForName:@"UIApplicationDidEnterBackgroundNotification" object:nil queue:main
              usingBlock:^(NSNotification *n) { tfo_mark_background(YES); }];
  [nc addObserverForName:@"UIApplicationWillEnterForegroundNotification" object:nil queue:main
              usingBlock:^(NSNotification *n) { tfo_mark_background(NO); g_coming_up = YES; }];
  [nc addObserverForName:@"UIApplicationDidBecomeActiveNotification" object:nil queue:main
              usingBlock:^(NSNotification *n) { g_coming_up = NO; tfo_warm_later(tfo_key_window()); }];

  // A request: the agent writes a nonce and the bundle it asks about, on two lines, to `request` in the directory, by
  // rename, and the observer of that bundle, watching the directory, answers it once. Every app observed since the boot
  // watches here, and one sent behind another can still answer for a few seconds (iOS 27.0): it would answer first, or
  // over the right answer. The host's /tmp is the simulator's, so this costs no process on either side; asking
  // through a Darwin notification needed a `simctl spawn` per request, 441 ms measured. Answered on the main queue,
  // where UIKit is. An app still coming up (launched, or opened from its icon) is given until it is active, up to a
  // deadline, so the first tap's read is not lost to the transition; an app made inactive by an alert answers at once.
  int dirfd = open(g_dir.fileSystemRepresentation, O_EVTONLY);
  if (dirfd < 0) return;
  dispatch_source_t watch = dispatch_source_create(DISPATCH_SOURCE_TYPE_VNODE, (uintptr_t)dirfd, DISPATCH_VNODE_WRITE,
                                                   dispatch_get_main_queue());
  static uint64_t last = 0;
  NSString *request = [g_dir stringByAppendingPathComponent:@"request"];
  void (^handle)(void) = ^{
    tfo_lift_request();
    NSString *text = [NSString stringWithContentsOfFile:request encoding:NSUTF8StringEncoding error:nil];
    NSArray<NSString *> *lines = [text componentsSeparatedByString:@"\n"];
    if (lines.count != 2 || ![lines[1] isEqualToString:g_bundle]) return;
    // `tree:<nonce>` asks for the UI tree (#1505). An observer from before it reads the nonce as 0 and answers nothing,
    // which the agent takes as silence and reads the runner.
    // `reach:<nonce>` asks where touches meant for the targets in `reach.<nonce>.json` land (#1505 PR C); an observer
    // from before it is silent the same way, and the agent asks it only of an app whose tree answer said `reach`.
    BOOL tree = [lines[0] hasPrefix:@"tree:"];
    BOOL reach = [lines[0] hasPrefix:@"reach:"];
    NSString *digits = tree ? [lines[0] substringFromIndex:5] : reach ? [lines[0] substringFromIndex:6] : lines[0];
    uint64_t nonce = strtoull(digits.UTF8String ?: "0", NULL, 10);
    if (nonce == 0 || nonce == last) return;
    last = nonce;
    __block int waited = 0;
    __block void (^answer)(void);
    answer = ^{
      if (g_coming_up && !tfo_active() && waited < 20) {   // 20 × 50 ms
        waited++;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 50 * NSEC_PER_MSEC), dispatch_get_main_queue(), answer);
        return;
      }
      if (tree) tfo_tree_answer(nonce);
      else if (reach) tfo_reach_answer(nonce, waited * 50);
      else tfo_answer(nonce, waited * 50);
      answer = nil;
    };
    answer();
  };
  dispatch_source_set_event_handler(watch, handle);
  dispatch_source_set_cancel_handler(watch, ^{ close(dirfd); });
  dispatch_resume(watch);
  dispatch_async(dispatch_get_main_queue(), ^{ tfo_wrap_send_event(); });
  static dispatch_source_t g_watch;   // held for the life of the process
  g_watch = watch;
  // A request written before this process was watching (the agent asks right after a launch returns) sends no event:
  // answered now, if it is fresh — one the agent has given up on is left alone, and its stale answer would only sit on
  // disk.
  struct stat rq;
  if (stat(request.fileSystemRepresentation, &rq) == 0 && time(NULL) - rq.st_mtimespec.tv_sec <= 2) {
    dispatch_async(dispatch_get_main_queue(), handle);
  }
}
