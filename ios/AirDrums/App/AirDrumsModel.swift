import AVFoundation
import QuartzCore
import SwiftUI

/// Ties the pipeline together: camera -> pose -> hit detection -> audio,
/// and publishes state for the UI.
final class AirDrumsModel: ObservableObject {
    @Published var zones: [DrumZone] {
        didSet { zoneLock.withLock { zoneSnapshot = zones } }
    }
    @Published private(set) var pose: BodyPose?
    @Published private(set) var imageSize = CGSize(width: 1280, height: 720)
    @Published private(set) var hitCounts: [DrumPiece: Int] = [:]
    @Published private(set) var fps: Double = 0
    @Published private(set) var processingMs: Double = 0
    @Published var isEditing = false
    @Published var showSkeleton = true
    @Published var sensitivity: Double = 1.0 {
        didSet { hitDetector.sensitivity = sensitivity }
    }
    @Published var message: String?

    let camera = CameraManager()
    private let poseDetector = PoseDetector()
    private let hitDetector = HitDetector()
    private let audio = DrumAudioEngine()

    // Zones are edited on main and read on the video queue.
    private let zoneLock = NSLock()
    private var zoneSnapshot: [DrumZone]
    // Video-queue only.
    private var frameTimes: [CFTimeInterval] = []

    init() {
        let saved = ZoneStore.load() ?? KitLayout.defaultZones()
        zones = saved
        zoneSnapshot = saved
        camera.onFrame = { [weak self] buffer in self?.process(buffer) }
    }

    func start() {
        camera.start { [weak self] in
            self?.message = "Camera access is off. Turn it on in Settings > AirDrums."
        }
    }

    func stop() { camera.stop() }

    func switchCamera() {
        camera.switchCamera()
        hitDetector.reset()
    }

    func saveZones() { ZoneStore.save(zones) }

    /// Re-centers the kit around the player's current position and size.
    func autoFitKit() {
        guard let pose, let hip = pose.joints[.root], pose.joints[.neck] != nil else {
            show("Sit in view so the camera can see your whole upper body, then try again.")
            return
        }
        zones = KitLayout.zones(hip: hip, torso: pose.bodyScale,
                                aspect: imageSize.width / max(imageSize.height, 1))
        saveZones()
        show("Kit fitted to you")
    }

    func resetKit() {
        zones = KitLayout.defaultZones()
        saveZones()
    }

    func show(_ text: String) {
        message = text
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
            if self?.message == text { self?.message = nil }
        }
    }

    // MARK: - Video queue

    private func process(_ sampleBuffer: CMSampleBuffer) {
        let start = CACurrentMediaTime()

        let pose = poseDetector.detect(in: sampleBuffer)
        var hits: [HitEvent] = []
        if let pose {
            let zones = zoneLock.withLock { zoneSnapshot }
            hits = hitDetector.process(pose: pose, zones: zones)
        } else {
            hitDetector.reset()
        }

        // Play immediately from this queue: don't wait for the main thread.
        for hit in hits { audio.play(hit.piece, velocity: hit.velocity) }

        let elapsedMs = (CACurrentMediaTime() - start) * 1000
        frameTimes.append(start)
        frameTimes.removeAll { start - $0 > 1 }
        let currentFps = Double(frameTimes.count)

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.pose = pose
            if let size = pose?.imageSize, size != self.imageSize { self.imageSize = size }
            for hit in hits { self.hitCounts[hit.piece, default: 0] += 1 }
            self.fps = currentFps
            self.processingMs = elapsedMs
        }
    }
}
