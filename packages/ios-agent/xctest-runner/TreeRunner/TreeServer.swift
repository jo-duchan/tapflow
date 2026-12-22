import Foundation
import Network
import XCTest

// Minimal HTTP server that serves a target app's accessibility tree.
// Runs inside the resident UI-test process, so tree reads are window-agnostic
// (no Simulator.app window required — the tapflow headless path).
//
// Routes:
//   GET /health                     → the token the host passed, or "ok" without one (readiness probe)
//   GET /tree?bundleId=<id>         → `TAPFLOW_INTERFACE_ORIENTATION <UIInterfaceOrientation or 0>`, then the app's
//                                     XCUIApplication.debugDescription (text), then — while SpringBoard shows an
//                                     alert over it — a `TAPFLOW_SYSTEM_ALERT` line and that alert's debugDescription
//   GET /field?bundleId=<id>        → the keyboard-focused text field as JSON, or `{"reason": …}` (Flow Capture, #1135),
//                                     with the soft keyboard beside it
//   GET /keyboard?bundleId=<id>     → the soft keyboard as JSON: `{"shown", "rect"?, "orientation"}` (#1135)
//   GET /reach?bundleId=<id>&targets=<base64 JSON>
//                                   → `{"results": [ReachResult]}`: where a touch meant for each element lands (#1125)
final class TreeServer {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "dev.tapflow.treeserver")
    private let token: String

    init(port: UInt16, token: String) throws {
        self.token = token
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        guard let nwPort = NWEndpoint.Port(rawValue: port) else {
            throw NSError(domain: "TreeServer", code: 1, userInfo: [NSLocalizedDescriptionKey: "invalid port \(port)"])
        }
        // Bind loopback ONLY. The simulator shares the host's network stack, so a
        // default all-interfaces bind would expose the app's UI tree to the LAN with
        // no auth — tapflow keeps app data inside the machine. requiredLocalEndpoint
        // forces the listen socket onto 127.0.0.1 (requiredInterfaceType alone does not).
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: NWEndpoint.Host("127.0.0.1"), port: nwPort)
        listener = try NWListener(using: params)
    }

    func start() {
        listener.newConnectionHandler = { [weak self] conn in
            guard let self else { return }
            conn.start(queue: self.queue)
            self.receive(conn, buffer: Data())
        }
        // Surface a bind failure immediately by
        // exiting — otherwise the process stays alive looking "ready" and the host
        // only fails after the full 90s /health poll.
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                // Announced only once bound, with the port the kernel gave (the host passes 0), because the host
                // talks to nothing but the port this line names. Printed before the bind, as it once was, a runner
                // that lost its port still announced it, and the host then read another simulator's tree from
                // whoever held it.
                print("TAPFLOW_TREE_READY port=\(self?.listener.port?.rawValue ?? 0)")
                fflush(stdout)
            case .failed(let error):
                FileHandle.standardError.write(Data("tree server failed to bind: \(error)\n".utf8))
                exit(1)
            default:
                break
            }
        }
        listener.start(queue: queue)
    }

    // Accumulate bytes until the full request head arrives (GET has no body).
    private func receive(_ conn: NWConnection, buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            var buf = buffer
            if let data { buf.append(data) }
            if let head = String(data: buf, encoding: .utf8), head.contains("\r\n\r\n") {
                self.handleRequest(conn, head: head)
                return
            }
            if isComplete || error != nil { conn.cancel(); return }
            self.receive(conn, buffer: buf)
        }
    }

    private func handleRequest(_ conn: NWConnection, head: String) {
        let requestLine = head.split(separator: "\r\n", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
        let parts = requestLine.split(separator: " ")
        let path = parts.count >= 2 ? String(parts[1]) : "/"
        // XCUITest snapshot access must run on the main thread.
        DispatchQueue.main.async {
            let (status, body) = Self.route(path, token: self.token)
            self.respond(conn, status: status, body: body)
        }
    }

    private static func route(_ path: String, token: String) -> (String, String) {
        if path.hasPrefix("/health") {
            // The token tells the host this is the runner it started, not one another agent left on the port.
            return ("200 OK", token.isEmpty ? "ok" : token)
        }
        if path.hasPrefix("/tree") {
            guard let bundleId = query(path, "bundleId"), !bundleId.isEmpty else {
                return ("400 Bad Request", "missing bundleId")
            }
            let app = XCUIApplication(bundleIdentifier: bundleId)
            // The app's own interface orientation, which the tree's frames are in. Touches go to the portrait
            // framebuffer, so this — not the device's held orientation — is what turns a tree point into a touch
            // point (a portrait-locked app stays portrait on a turned device). Read as WebDriverAgent does, through a
            // private XCUIApplication property, and only once the app is up: while it is still starting, the tree is
            // a "not found" query chain and the getter has no app to ask. Read on both sides of the tree, and 0 when
            // the two differ — a turn caught mid-way is no information, not the wrong one. One line ahead of the tree.
            // `state` is public and asks nothing of the app; the private getter is only reached past it.
            let up = app.state == .runningForeground
            let before = up ? Self.interfaceOrientation(app) : 0
            let tree = app.debugDescription
            let orientation = up && tree.contains("Element subtree:") && before == Self.interfaceOrientation(app) ? before : 0
            let alert = up ? Self.systemAlert() : nil
            return ("200 OK", "TAPFLOW_INTERFACE_ORIENTATION \(orientation)\n" + tree
                + (alert.map { "\n\(Self.systemAlertMarker)\n" + $0.debugDescription } ?? ""))
        }
        if path.hasPrefix("/field") {
            guard let bundleId = query(path, "bundleId"), !bundleId.isEmpty else {
                return ("400 Bad Request", "missing bundleId")
            }
            return ("200 OK", Self.field(XCUIApplication(bundleIdentifier: bundleId)))
        }
        if path.hasPrefix("/keyboard") {
            guard let bundleId = query(path, "bundleId"), !bundleId.isEmpty else {
                return ("400 Bad Request", "missing bundleId")
            }
            return ("200 OK", json(Self.keyboard(XCUIApplication(bundleIdentifier: bundleId))))
        }
        if path.hasPrefix("/reach") {
            guard let bundleId = query(path, "bundleId"), !bundleId.isEmpty else { return ("400 Bad Request", "missing bundleId") }
            guard let raw = query(path, "targets"), let data = Data(base64Encoded: raw),
                  let targets = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else {
                return ("400 Bad Request", "targets must be base64 JSON")
            }
            let app = XCUIApplication(bundleIdentifier: bundleId)
            guard app.state == .runningForeground else {
                return ("200 OK", json(["results": targets.map { _ in ["state": "unknown", "reason": "the app is not in front"] }]))
            }
            let window = app.windows.firstMatch.frame
            guard let alert = Self.systemAlert() else {
                return ("200 OK", json(["results": targets.map { Self.reach(app, window: window, $0) }]))
            }
            return ("200 OK", json(["results": targets.map { Self.reach(app, alert: alert, window: window, $0) }]))
        }
        return ("404 Not Found", "unknown route")
    }

    /**
     * Where a touch meant for `target` lands (#1125), judged by XCTest, not by the frame's centre, which a tab bar or a
     * scrim can cover: measured, a SwiftUI row under the tab bar is hittable at (0.10, 0.885) while its centre is the
     * Hard tab's button. The element is found again by identifier, else label, narrowed to the type it was read as,
     * and the candidate whose frame — clipped to the window and normalized as the tree's are (`xcuiTree.ts`) — is
     * nearest the one the client read.
     *
     * The point is `hitPointCoordinate.screenPoint` over the portrait screen: measured on a landscape app, that point is
     * in the portrait screen's space, not the window's, which is the space a touch is sent in — so a client never turns
     * it. `hitPointCoordinate` is private (WebDriverAgent reads it too); without it the answer is `unknown`, never the
     * centre, which is the false pass this exists to end.
     */
    private static func reach(_ app: XCUIElement, window: CGRect, _ target: [String: Any]) -> [String: Any] {
        guard window.width > 0, window.height > 0 else { return ["state": "unknown", "reason": "no window"] }
        let f = target["frame"] as? [String: Double] ?? [:]
        let want = CGRect(x: f["x"] ?? 0, y: f["y"] ?? 0, width: f["width"] ?? 0, height: f["height"] ?? 0)
        let find = { (all: XCUIElementQuery) -> XCUIElementQuery in
            if let id = target["identifier"] as? String, !id.isEmpty { return all.matching(identifier: id) }
            return all.matching(NSPredicate(format: "label == %@", target["label"] as? String ?? ""))
        }
        // A web link is two elements with one label and one frame, a Link and its StaticText (#1420): found by label
        // alone they tie at distance 0 and the answer is always `missing`. The type the client read separates them.
        // Only for a name in the table, and back to every type when that finds nothing, so a type XCTest reports under
        // another name than the tree's debugDescription answers as it did before.
        // `count` resolves the query each time it is read, so the typed one is counted once and kept.
        var query = find(app.descendants(matching: .any))
        var count = -1
        if let raw = target["rawRole"] as? String, let type = Self.elementTypes[raw] {
            let typed = find(app.descendants(matching: type))
            let n = typed.count
            if n > 0 { query = typed; count = n }
        }
        if count < 0 { count = query.count }
        var candidates: [(element: XCUIElement, frame: CGRect, distance: Double)] = []
        // A long list can repeat one label past the cap, so a match beyond it may be the one on screen: then nothing
        // below may say it is not there, only that it cannot judge.
        let inspected = min(count, 24)
        let truncated = count > inspected
        for i in 0..<inspected {
            let element = query.element(boundBy: i)
            guard let frame = clipped(element.frame, to: window) else { continue }
            // Double, not CGFloat: Xcode 26.6 refused a CGFloat for the tuple's Double below and the runner failed to build.
            let d = Double(abs(frame.minX - want.minX) + abs(frame.minY - want.minY) + abs(frame.width - want.width) + abs(frame.height - want.height))
            candidates.append((element, frame, d))
        }
        let onScreen = candidates.count
        if count > 0 && onScreen == 0 {
            return truncated ? ["state": "unknown", "reason": "too many matches to judge"] : ["state": "offscreen"]
        }
        let nearest = candidates.sorted { $0.distance < $1.distance }
        // Not the element the client read: gone, moved past rounding, or two equally near. Read again, never guess.
        // Except one element the app lists twice (#1499): React Native gives each text a child with the same type,
        // label and frame, and the two tied here on every read, so every tap on the text failed. A touch on either lands
        // in the same place, so that tie is one answer, not a guess; one hittable copy answers for both.
        guard let first = nearest.first, first.distance < 0.02 else {
            return truncated ? ["state": "unknown", "reason": "too many matches to judge"] : ["state": "missing", "candidates": onScreen]
        }
        let tied = nearest.filter { $0.distance - first.distance <= 0.002 }
        guard tied.allSatisfy({ Self.sameFrame($0.frame, first.frame) }) else {
            return truncated ? ["state": "unknown", "reason": "too many matches to judge"] : ["state": "missing", "candidates": onScreen]
        }
        guard let found = tied.first(where: { $0.element.isHittable }) else { return ["state": "occluded"] }
        guard found.element.responds(to: NSSelectorFromString("hitPointCoordinate")),
              let hit = found.element.value(forKey: "hitPointCoordinate") as? XCUICoordinate else {
            return ["state": "unknown", "reason": "this Xcode gives no hit point"]
        }
        let portrait = CGSize(width: min(window.width, window.height), height: max(window.width, window.height))
        let centre = found.element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).screenPoint
        let p = hit.screenPoint
        return [
            "state": "reachable",
            "point": [p.x / portrait.width, p.y / portrait.height],
            "atCentre": hypot(p.x - centre.x, p.y - centre.y) < 1.5,
            "frame": ["x": found.frame.minX, "y": found.frame.minY, "width": found.frame.width, "height": found.frame.height],
        ]
    }

    /// The line `/tree` puts before a SpringBoard alert's debugDescription (`xcuiTree.ts` splits on it).
    private static let systemAlertMarker = "TAPFLOW_SYSTEM_ALERT"

    /**
     * The alert SpringBoard shows over the app — a permission prompt, a sign-in, a call — or nil. It belongs to
     * SpringBoard, so the app's own tree never holds it, and a tap meant for an app element under it lands on it
     * (measured on iOS 26.5: Maps' location prompt over its sheet, whose text read `reachable` through it).
     */
    private static let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private static func systemAlert() -> XCUIElement? {
        let alert = springboard.alerts.firstMatch
        return alert.exists ? alert : nil
    }

    /// `reach` while a SpringBoard alert is up: an element of the alert is answered from it, whatever the answer
    /// (still animating in is `occluded` or `unknown`, not the app's `missing`); an app element the app would call
    /// reachable is `occluded` by the alert, anywhere on the screen. The alert is modal: its window covers the whole
    /// screen with a dimming layer (a node the size of the screen in its tree), so a touch outside its box reaches
    /// nothing in the app either.
    private static func reach(_ app: XCUIApplication, alert: XCUIElement, window: CGRect, _ target: [String: Any]) -> [String: Any] {
        // Missing from the alert, even with a namesake there (an app's "OK" beside the alert's), is looked for in the app.
        // Not handled: an app element with the alert element's label, type, identifier and frame is answered as the
        // alert's, since a target carries no origin; telling them apart needs one carried from the tree read.
        let own = reach(alert, window: window, target)
        if own["state"] as? String != "missing" { return own }
        let result = reach(app, window: window, target)
        guard result["state"] as? String == "reachable" else { return result }
        return ["state": "occluded", "by": alert.label]
    }

    /// Two normalized frames the same to the tree's precision (`xcuiTree.ts` rounds to four places).
    private static func sameFrame(_ a: CGRect, _ b: CGRect) -> Bool {
        abs(a.minX - b.minX) < 0.0001 && abs(a.minY - b.minY) < 0.0001
            && abs(a.width - b.width) < 0.0001 && abs(a.height - b.height) < 0.0001
    }

    /// `frame` clipped to `window` and normalized by it, as `xcuiTree.ts` does; nil when no part is on screen.
    private static func clipped(_ frame: CGRect, to window: CGRect) -> CGRect? {
        let x1 = max(0, (frame.minX - window.minX) / window.width), y1 = max(0, (frame.minY - window.minY) / window.height)
        let x2 = min(1, (frame.maxX - window.minX) / window.width), y2 = min(1, (frame.maxY - window.minY) / window.height)
        guard x2 > x1, y2 > y1 else { return nil }
        return CGRect(x: x1, y: y1, width: x2 - x1, height: y2 - y1)
    }

    /// The tree's type names (`xcuiTree.ts`, read from debugDescription) that `reach` narrows by. Partial on purpose:
    /// a name not here is looked up across every type, as before.
    private static let elementTypes: [String: XCUIElement.ElementType] = [
        "Button": .button, "Key": .key, "Link": .link, "StaticText": .staticText, "Image": .image, "Icon": .icon,
        "Cell": .cell, "Switch": .switch, "Toggle": .toggle, "CheckBox": .checkBox, "Slider": .slider,
        "TextField": .textField, "SecureTextField": .secureTextField, "SearchField": .searchField, "TextView": .textView,
        "TabBar": .tabBar, "TabGroup": .tabGroup, "Table": .table, "CollectionView": .collectionView,
        "ScrollView": .scrollView, "NavigationBar": .navigationBar, "WebView": .webView, "Other": .other,
    ]

    private static let textInputTypes: [XCUIElement.ElementType] = [.textField, .secureTextField, .searchField, .textView]

    /// The text field that has keyboard focus, as JSON — what Flow Capture records as the text a person really typed
    /// (#1135). Not the tree's `value:`, which debugDescription prints unquoted and cuts at 18 characters (measured).
    /// A secure field's value never leaves this process: it reads `•••` anyway, and its length is a secret too.
    private static func field(_ app: XCUIApplication) -> String {
        guard app.state == .runningForeground else { return json(["reason": "no-app"]) }
        let keyboard = Self.keyboard(app)
        let inputs = app.descendants(matching: .any)
            .matching(NSPredicate(format: "elementType IN %@", textInputTypes.map { $0.rawValue }))
            .matching(NSPredicate(format: "hasKeyboardFocus == YES"))
        let found = inputs.allElementsBoundByIndex
        // Exactly one, or nothing is claimed: a second focused input means the read cannot say which one was typed in.
        guard found.count == 1, let snapshot = try? found[0].snapshot() else {
            return json(["reason": found.isEmpty ? "no-focus" : "ambiguous", "keyboard": keyboard])
        }
        let frame = snapshot.frame
        var out: [String: Any] = [
            "identifier": snapshot.identifier,
            "placeholder": snapshot.placeholderValue ?? "",
            "frame": ["x": frame.origin.x, "y": frame.origin.y, "width": frame.size.width, "height": frame.size.height],
            "type": snapshot.elementType == .secureTextField ? "secure" : "text",
            "keyboard": keyboard,
        ]
        if snapshot.elementType == .secureTextField { out["reason"] = "secure"; return json(out) }
        let value = (snapshot.value as? String) ?? ""
        // UIKit puts the placeholder in an empty field's value (measured; SwiftUI does not). A field whose typed text
        // equals its placeholder reads as empty here — the one case this cannot tell apart.
        out["value"] = !value.isEmpty && value == snapshot.placeholderValue ? "" : value
        return json(out)
    }

    /// The soft keyboard, as fractions of the app's window in its interface orientation (the tree's space), with that
    /// orientation so the host can turn it into the framebuffer a touch lands in. Its bottom row (globe, dictation) sits
    /// below the `Keyboard` element (measured), so the rect runs to the window's bottom edge. Not shown with a hardware
    /// keyboard connected, where there is no soft one.
    private static func keyboard(_ app: XCUIApplication) -> [String: Any] {
        let orientation = Self.interfaceOrientation(app)
        guard app.state == .runningForeground else { return ["shown": NSNull(), "orientation": orientation] }
        let element = app.keyboards.firstMatch
        guard element.exists else { return ["shown": false, "orientation": orientation] }
        let window = app.frame
        let frame = element.frame
        guard window.width > 0, window.height > 0, !frame.isEmpty else { return ["shown": true, "orientation": orientation] }
        let top = max(frame.minY, window.minY)
        let rect: [String: Double] = [
            "x": Double((frame.minX - window.minX) / window.width),
            "y": Double((top - window.minY) / window.height),
            "width": Double(frame.width / window.width),
            "height": Double((window.maxY - top) / window.height),
        ]
        return ["shown": true, "rect": rect, "orientation": orientation]
    }

    private static func json(_ object: [String: Any]) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: object), let text = String(data: data, encoding: .utf8) else { return "{}" }
        return text
    }

    /// UIInterfaceOrientation (1 portrait, 2 upside down, 3 landscape right, 4 landscape left), or 0 when the
    /// runtime has no such property — guarded, so a missing getter answers 0 rather than raising.
    private static func interfaceOrientation(_ app: XCUIApplication) -> Int {
        guard app.responds(to: NSSelectorFromString("interfaceOrientation")) else { return 0 }
        return (app.value(forKey: "interfaceOrientation") as? Int) ?? 0
    }

    private static func query(_ path: String, _ key: String) -> String? {
        guard let q = path.split(separator: "?").dropFirst().first else { return nil }
        for pair in q.split(separator: "&") {
            let kv = pair.split(separator: "=", maxSplits: 1)
            if kv.count == 2 && kv[0] == key {
                let raw = String(kv[1])
                return raw.removingPercentEncoding ?? raw
            }
        }
        return nil
    }

    private func respond(_ conn: NWConnection, status: String, body: String) {
        let bytes = Array(body.utf8)
        let header = "HTTP/1.1 \(status)\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: \(bytes.count)\r\nConnection: close\r\n\r\n"
        var out = Data(header.utf8)
        out.append(contentsOf: bytes)
        conn.send(content: out, completion: .contentProcessed { _ in conn.cancel() })
    }
}
