import Foundation
import UIKit
import Capacitor
import PushKit
import CallKit
import AVFoundation

@objc(KontakBridgeViewController)
public class KontakBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(KontakCallPlugin())
    }
}

final class KontakCallManager: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
    static let shared = KontakCallManager()

    private var pushRegistry: PKPushRegistry?
    private let provider: CXProvider
    private let callController = CXCallController()
    private var started = false

    private(set) var voipToken: String?
    private var uuidToCallId: [UUID: String] = [:]
    private var callIdToUuid: [String: UUID] = [:]
    private var pendingAction: (action: String, callId: String, ts: Date)?

    weak var plugin: KontakCallPlugin?

    private override init() {
        let config = CXProviderConfiguration(localizedName: "Kontak")
        config.supportsVideo = true
        config.maximumCallsPerCallGroup = 1
        config.maximumCallGroups = 1
        config.supportedHandleTypes = [.generic]
        self.provider = CXProvider(configuration: config)
        super.init()
        self.provider.setDelegate(self, queue: .main)
    }

    func start() {
        guard !started else { return }
        started = true
        let registry = PKPushRegistry(queue: .main)
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        self.pushRegistry = registry
    }

    var isSandbox: Bool {
        #if DEBUG
        return true
        #else
        return false
        #endif
    }

    var bundleId: String {
        return Bundle.main.bundleIdentifier ?? "com.klirline.kontak"
    }

    func consumePendingAction() -> (action: String, callId: String)? {
        guard let p = pendingAction else { return nil }
        pendingAction = nil
        if Date().timeIntervalSince(p.ts) > 60 { return nil }
        return (p.action, p.callId)
    }

    func endCall(callId: String) {
        if !callId.isEmpty, let uuid = callIdToUuid[callId] {
            requestEnd(uuid: uuid, callId: callId)
            return
        }
        for (uuid, cid) in uuidToCallId {
            requestEnd(uuid: uuid, callId: cid)
        }
    }

    private func requestEnd(uuid: UUID, callId: String) {
        let action = CXEndCallAction(call: uuid)
        let tx = CXTransaction(action: action)
        callController.request(tx) { [weak self] err in
            if err != nil {
                self?.provider.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
            }
        }
        uuidToCallId.removeValue(forKey: uuid)
        callIdToUuid.removeValue(forKey: callId)
    }

    private func configureAudioSession() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .defaultToSpeaker])
            try session.setActive(true)
        } catch {
            NSLog("KontakCallManager audio session error: \(error)")
        }
    }

    // MARK: - PKPushRegistryDelegate

    func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
        guard type == .voIP else { return }
        let hex = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        self.voipToken = hex
        self.plugin?.emitPushToken(hex)
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        guard type == .voIP else { return }
        self.voipToken = nil
    }

    func pushRegistry(
        _ registry: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        guard type == .voIP else {
            completion()
            return
        }

        let dict = payload.dictionaryPayload
        let kind = (dict["kind"] as? String) ?? "call"
        let callId = (dict["callId"] as? String) ?? UUID().uuidString
        let fromName = (dict["fromName"] as? String) ?? "Kontak"
        let mode = (dict["mode"] as? String) ?? "audio"

        if kind == "call_cancel" || kind == "call_answered" {
            if let uuid = callIdToUuid.removeValue(forKey: callId) {
                uuidToCallId.removeValue(forKey: uuid)
                provider.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
            }
            completion()
            return
        }

        // Apple iOS 13+ strictly requires calling reportNewIncomingCall synchronously
        // inside didReceiveIncomingPushWith for every VoIP push.
        let uuid = UUID(uuidString: callId) ?? UUID()
        uuidToCallId[uuid] = callId
        callIdToUuid[callId] = uuid

        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: fromName)
        update.localizedCallerName = fromName
        update.hasVideo = (mode == "video")
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false

        configureAudioSession()

        provider.reportNewIncomingCall(with: uuid, update: update) { _ in
            completion()
        }
    }

    // MARK: - CXProviderDelegate

    func providerDidReset(_ provider: CXProvider) {
        uuidToCallId.removeAll()
        callIdToUuid.removeAll()
    }

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        configureAudioSession()
        let callId = uuidToCallId[action.callUUID] ?? action.callUUID.uuidString
        pendingAction = ("accept", callId, Date())
        plugin?.emitCallAction("accept", callId: callId)
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        let callId = uuidToCallId.removeValue(forKey: action.callUUID) ?? action.callUUID.uuidString
        callIdToUuid.removeValue(forKey: callId)
        pendingAction = ("decline", callId, Date())
        plugin?.emitCallAction("decline", callId: callId)
        action.fulfill()
    }

    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        configureAudioSession()
    }
}

@objc(KontakCallPlugin)
public class KontakCallPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KontakCallPlugin"
    public let jsName = "KontakCall"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getPushToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "consumePendingAction", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        super.load()
        KontakCallManager.shared.plugin = self
        KontakCallManager.shared.start()
    }

    @objc func getPushToken(_ call: CAPPluginCall) {
        let mgr = KontakCallManager.shared
        if let token = mgr.voipToken {
            call.resolve([
                "platform": "ios_voip",
                "token": token,
                "bundleId": mgr.bundleId,
                "sandbox": mgr.isSandbox,
                "configured": true,
            ])
        } else {
            call.resolve([
                "platform": "ios_voip",
                "token": NSNull(),
                "bundleId": mgr.bundleId,
                "sandbox": mgr.isSandbox,
                "configured": false,
            ])
        }
    }

    @objc func consumePendingAction(_ call: CAPPluginCall) {
        if let pending = KontakCallManager.shared.consumePendingAction() {
            call.resolve([
                "action": pending.action,
                "callId": pending.callId,
            ])
        } else {
            call.resolve([
                "action": NSNull(),
            ])
        }
    }

    @objc func endCall(_ call: CAPPluginCall) {
        let callId = call.getString("callId") ?? ""
        KontakCallManager.shared.endCall(callId: callId)
        call.resolve(["ok": true])
    }

    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        AVAudioSession.sharedInstance().requestRecordPermission { granted in
            call.resolve(["audio": granted])
        }
    }

    func emitPushToken(_ token: String) {
        let mgr = KontakCallManager.shared
        notifyListeners("pushToken", data: [
            "platform": "ios_voip",
            "token": token,
            "bundleId": mgr.bundleId,
            "sandbox": mgr.isSandbox,
        ], retainUntilConsumed: true)
    }

    func emitCallAction(_ action: String, callId: String) {
        let eventName = action == "accept" ? "callAccept" : "callDecline"
        notifyListeners(eventName, data: ["callId": callId], retainUntilConsumed: true)
    }
}
