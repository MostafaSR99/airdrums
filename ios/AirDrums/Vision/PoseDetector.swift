import CoreMedia
import Vision

typealias Joint = VNHumanBodyPoseObservation.JointName

/// One frame of body tracking, in normalized image coordinates (origin top-left).
struct BodyPose {
    var joints: [Joint: CGPoint]
    /// Where each limb "hits": an estimated stick tip for hands, the ankle for feet.
    var strikePoints: [Limb: CGPoint]
    /// Torso length (neck to hip center) in normalized-y units. Used to make speeds
    /// independent of how far the player sits from the camera.
    var bodyScale: CGFloat
    var imageSize: CGSize
    var timestamp: TimeInterval

    static let bones: [(Joint, Joint)] = [
        (.nose, .neck),
        (.neck, .leftShoulder), (.neck, .rightShoulder),
        (.leftShoulder, .leftElbow), (.leftElbow, .leftWrist),
        (.rightShoulder, .rightElbow), (.rightElbow, .rightWrist),
        (.neck, .root),
        (.root, .leftHip), (.root, .rightHip),
        (.leftHip, .leftKnee), (.leftKnee, .leftAnkle),
        (.rightHip, .rightKnee), (.rightKnee, .rightAnkle),
    ]
}

final class PoseDetector {
    /// How far past the wrist the "stick tip" is, as a fraction of forearm length.
    /// The stick roughly continues the forearm line during a stroke.
    var stickExtension: CGFloat = 0.6
    var minimumConfidence: Float = 0.3

    private let request = VNDetectHumanBodyPoseRequest()

    /// Must be called from a single serial queue.
    func detect(in sampleBuffer: CMSampleBuffer) -> BodyPose? {
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return nil }
        let size = CGSize(width: CVPixelBufferGetWidth(pixelBuffer),
                          height: CVPixelBufferGetHeight(pixelBuffer))
        let time = CMSampleBufferGetPresentationTimeStamp(sampleBuffer).seconds

        // Frames are already rotated upright and mirrored by the capture connection.
        let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up)
        do { try handler.perform([request]) } catch { return nil }

        guard let observation = request.results?.first,
              let points = try? observation.recognizedPoints(.all) else { return nil }

        var joints: [Joint: CGPoint] = [:]
        for (name, point) in points where point.confidence >= minimumConfidence {
            // Vision uses a bottom-left origin; flip to top-left.
            joints[name] = CGPoint(x: point.location.x, y: 1 - point.location.y)
        }
        guard !joints.isEmpty else { return nil }

        let aspect = size.width / max(size.height, 1)
        var scale: CGFloat = 0.3
        if let neck = joints[.neck], let root = joints[.root] {
            scale = max(hypot((neck.x - root.x) * aspect, neck.y - root.y), 0.05)
        }

        var strikes: [Limb: CGPoint] = [:]
        strikes[.leftHand] = stickTip(wrist: joints[.leftWrist], elbow: joints[.leftElbow])
        strikes[.rightHand] = stickTip(wrist: joints[.rightWrist], elbow: joints[.rightElbow])
        strikes[.leftFoot] = joints[.leftAnkle]
        strikes[.rightFoot] = joints[.rightAnkle]

        return BodyPose(joints: joints, strikePoints: strikes, bodyScale: scale,
                        imageSize: size, timestamp: time)
    }

    private func stickTip(wrist: CGPoint?, elbow: CGPoint?) -> CGPoint? {
        guard let wrist else { return nil }
        guard let elbow else { return wrist }
        return CGPoint(x: wrist.x + (wrist.x - elbow.x) * stickExtension,
                       y: wrist.y + (wrist.y - elbow.y) * stickExtension)
    }
}
