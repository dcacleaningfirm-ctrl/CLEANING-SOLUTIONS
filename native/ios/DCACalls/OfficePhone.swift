import AVFoundation
import CallKit
import PushKit
import SwiftUI
import TwilioVoice

final class OfficePhone: NSObject, ObservableObject, PKPushRegistryDelegate, NotificationDelegate, CallDelegate, CXProviderDelegate {
    static let shared = OfficePhone()
    private let provider: CXProvider
    private let audio = DefaultAudioDevice()
    private var registry: PKPushRegistry?
    private var deviceToken: Data?
    private var invites = [UUID:CallInvite]()
    private var calls = [UUID:Call]()
    private var answers = [UUID:CXAnswerCallAction]()
    private var pendingPush: (() -> Void)?

    private override init() {
        let config = CXProviderConfiguration(localizedName:"DCA Pro")
        config.supportsVideo = false
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 1
        provider = CXProvider(configuration:config)
        super.init()
        audio.isEnabled = false
        TwilioVoiceSDK.audioDevice = audio
        provider.setDelegate(self, queue:.main)
    }
    func start() {
        let value = PKPushRegistry(queue:.main)
        registry = value
        value.delegate = self
        value.desiredPushTypes = [.voIP]
    }
    @MainActor func register() async throws { try await bind(enable:true) }
    @MainActor func unregister() async throws { try await bind(enable:false) }
    @MainActor private func bind(enable: Bool) async throws {
        guard let deviceToken else { throw OfficeAPI.problem("Waiting for Apple to register this iPhone. Try again in a moment.") }
        let result = try await OfficeAPI.action("token")
        guard let token = result["token"] as? String else { throw OfficeAPI.problem("Calling credentials unavailable.") }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            let completion: (Error?) -> Void = { error in
                if let error { continuation.resume(throwing:error) } else { continuation.resume() }
            }
            if enable { TwilioVoiceSDK.register(accessToken:token, deviceToken:deviceToken, completion:completion) }
            else { TwilioVoiceSDK.unregister(accessToken:token, deviceToken:deviceToken, completion:completion) }
        }
    }
    func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
        deviceToken = credentials.token
        if UserDefaults.standard.bool(forKey:"available") {
            Task { @MainActor in try? await register() }
        }
    }
    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) { deviceToken = nil }
    func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
        pendingPush?()
        pendingPush = completion
        TwilioVoiceSDK.handleNotification(payload.dictionaryPayload, delegate:self, delegateQueue:.main)
    }
    func callInviteReceived(callInvite: CallInvite) {
        let finish = pendingPush
        pendingPush = nil
        let id = callInvite.uuid
        invites[id] = callInvite
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type:.generic, value:callInvite.from ?? "DCA office caller")
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        provider.reportNewIncomingCall(with:id, update:update) { error in
            DispatchQueue.main.async {
                if error != nil { self.invites.removeValue(forKey:id)?.reject() }
                finish?()
            }
        }
    }
    func cancelledCallInviteReceived(cancelledCallInvite: CancelledCallInvite, error: Error) {
        if let id = invites.first(where:{ $0.value.callSid == cancelledCallInvite.callSid })?.key {
            invites.removeValue(forKey:id)
            provider.reportCall(with:id, endedAt:Date(), reason:.remoteEnded)
        }
        pendingPush?()
        pendingPush = nil
    }
    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        guard let invite = invites.removeValue(forKey:action.callUUID) else { action.fail(); return }
        audio.block()
        answers[action.callUUID] = action
        let options = AcceptOptions(callInvite:invite) { $0.uuid = invite.uuid }
        calls[action.callUUID] = invite.accept(options:options, delegate:self)
    }
    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        invites.removeValue(forKey:action.callUUID)?.reject()
        calls[action.callUUID]?.disconnect()
        answers.removeValue(forKey:action.callUUID)?.fail()
        action.fulfill()
    }
    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        guard let call = calls[action.callUUID] else { action.fail(); return }
        call.isMuted = action.isMuted
        action.fulfill()
    }
    func providerDidReset(_ provider: CXProvider) {
        for invite in invites.values { invite.reject() }
        for call in calls.values { call.disconnect() }
        for answer in answers.values { answer.fail() }
        answers.removeAll(); invites.removeAll(); calls.removeAll()
        audio.isEnabled = false
    }
    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) { audio.isEnabled = true }
    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) { audio.isEnabled = false }
    func callDidConnect(call: Call) {
        if let id = call.uuid { answers.removeValue(forKey:id)?.fulfill() }
    }
    func callDidFailToConnect(call: Call, error: Error) { ended(call, reason:.failed) }
    func callDidDisconnect(call: Call, error: Error?) { ended(call, reason:error == nil ? .remoteEnded : .failed) }
    private func ended(_ call: Call, reason: CXCallEndedReason) {
        guard let id = call.uuid else { return }
        answers.removeValue(forKey:id)?.fail()
        calls.removeValue(forKey:id)
        provider.reportCall(with:id, endedAt:Date(), reason:reason)
    }
}
