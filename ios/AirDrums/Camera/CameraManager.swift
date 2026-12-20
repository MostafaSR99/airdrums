import AVFoundation
import UIKit

/// Runs the capture session at 60 fps and hands every frame to `onFrame`
/// on a dedicated high-priority queue.
final class CameraManager: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    let session = AVCaptureSession()
    let previewLayer = AVCaptureVideoPreviewLayer()

    /// Called on the video queue for every captured frame.
    var onFrame: ((CMSampleBuffer) -> Void)?

    private let sessionQueue = DispatchQueue(label: "airdrums.session")
    private let videoQueue = DispatchQueue(label: "airdrums.video", qos: .userInteractive)
    private let videoOutput = AVCaptureVideoDataOutput()
    private var currentInput: AVCaptureDeviceInput?
    private var rotationCoordinator: AVCaptureDevice.RotationCoordinator?
    private var rotationObservations: [NSKeyValueObservation] = []
    private(set) var position: AVCaptureDevice.Position = .front

    override init() {
        super.init()
        previewLayer.session = session
        previewLayer.videoGravity = .resizeAspect
    }

    func start(position: AVCaptureDevice.Position = .front, onDenied: @escaping () -> Void) {
        AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
            guard let self else { return }
            guard granted else {
                DispatchQueue.main.async(execute: onDenied)
                return
            }
            self.sessionQueue.async {
                self.configure(position: position)
                if !self.session.isRunning { self.session.startRunning() }
            }
        }
    }

    func stop() {
        sessionQueue.async { [weak self] in
            guard let self, self.session.isRunning else { return }
            self.session.stopRunning()
        }
    }

    func switchCamera() {
        sessionQueue.async { [weak self] in
            guard let self else { return }
            self.configure(position: self.position == .front ? .back : .front)
        }
    }

    // MARK: - Configuration (session queue)

    private func configure(position: AVCaptureDevice.Position) {
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position),
              let input = try? AVCaptureDeviceInput(device: device) else { return }

        session.beginConfiguration()
        session.sessionPreset = .inputPriority

        if let currentInput { session.removeInput(currentInput) }
        guard session.canAddInput(input) else {
            if let currentInput { session.addInput(currentInput) }
            session.commitConfiguration()
            return
        }
        session.addInput(input)
        currentInput = input
        self.position = position

        if !session.outputs.contains(videoOutput) {
            videoOutput.videoSettings = [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
            ]
            // Never queue up stale frames: latency matters more than every frame.
            videoOutput.alwaysDiscardsLateVideoFrames = true
            videoOutput.setSampleBufferDelegate(self, queue: videoQueue)
            if session.canAddOutput(videoOutput) { session.addOutput(videoOutput) }
        }

        configureFrameRate(device, fps: 60)

        if let connection = videoOutput.connection(with: .video) {
            // Mirror front-camera frames so the analyzed image matches the mirror-like preview.
            connection.automaticallyAdjustsVideoMirroring = false
            if connection.isVideoMirroringSupported {
                connection.isVideoMirrored = (position == .front)
            }
        }

        session.commitConfiguration()

        DispatchQueue.main.async { [weak self] in self?.setupRotation(for: device) }
    }

    /// Picks a ~720p format that supports the requested frame rate. Smaller frames
    /// keep body-pose inference fast.
    private func configureFrameRate(_ device: AVCaptureDevice, fps: Double) {
        func width(_ f: AVCaptureDevice.Format) -> Int32 {
            CMVideoFormatDescriptionGetDimensions(f.formatDescription).width
        }
        let candidates = device.formats.filter { f in
            let w = width(f)
            return w >= 640 && w <= 1280 &&
                f.videoSupportedFrameRateRanges.contains { $0.maxFrameRate >= fps }
        }
        guard let format = candidates.max(by: { width($0) < width($1) }) else { return }
        do {
            try device.lockForConfiguration()
            device.activeFormat = format
            let duration = CMTime(value: 1, timescale: CMTimeScale(fps))
            device.activeVideoMinFrameDuration = duration
            device.activeVideoMaxFrameDuration = duration
            device.unlockForConfiguration()
        } catch {
            print("Could not set frame rate: \(error)")
        }
    }

    /// Keeps both the preview and the analyzed frames upright in landscape.
    private func setupRotation(for device: AVCaptureDevice) {
        rotationObservations.removeAll()
        let coordinator = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: previewLayer)
        rotationCoordinator = coordinator

        rotationObservations.append(
            coordinator.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) { [weak self] c, _ in
                let angle = c.videoRotationAngleForHorizonLevelPreview
                DispatchQueue.main.async {
                    guard let connection = self?.previewLayer.connection,
                          connection.isVideoRotationAngleSupported(angle) else { return }
                    connection.videoRotationAngle = angle
                }
            }
        )
        rotationObservations.append(
            coordinator.observe(\.videoRotationAngleForHorizonLevelCapture, options: [.initial, .new]) { [weak self] c, _ in
                let angle = c.videoRotationAngleForHorizonLevelCapture
                self?.sessionQueue.async {
                    guard let connection = self?.videoOutput.connection(with: .video),
                          connection.isVideoRotationAngleSupported(angle) else { return }
                    connection.videoRotationAngle = angle
                }
            }
        )
    }

    // MARK: - AVCaptureVideoDataOutputSampleBufferDelegate

    func captureOutput(_ output: AVCaptureOutput,
                       didOutput sampleBuffer: CMSampleBuffer,
                       from connection: AVCaptureConnection) {
        onFrame?(sampleBuffer)
    }
}
