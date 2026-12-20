import CoreGraphics
import Foundation

struct HitEvent {
    let piece: DrumPiece
    /// 0...1, from how fast the stroke was.
    let velocity: Float
    let point: CGPoint
    let limb: Limb
}

/// Turns a stream of body poses into drum hits.
///
/// A hit is a fast **downward stroke that suddenly stops or reverses**, which is
/// what a stick does when it bounces off a drum head. The hit lands on the zone
/// that holds the lowest point of the stroke.
final class HitDetector {
    private let lock = NSLock()
    private var _sensitivity: Double = 1.0
    /// Higher = softer movements trigger hits.
    var sensitivity: Double {
        get { lock.withLock { _sensitivity } }
        set { lock.withLock { _sensitivity = min(max(newValue, 0.3), 3.0) } }
    }

    // Speeds are in torso lengths per second.
    private let handStartSpeed = 1.4
    private let handMaxSpeed = 7.0
    private let footStartSpeed = 0.5
    private let footMaxSpeed = 3.0
    // Minimum stroke length in torso lengths; filters out tracking jitter.
    private let handMinTravel = 0.12
    private let footMinTravel = 0.04

    private var trackers: [Limb: StrokeTracker] = [:]
    private var smoothedScale: Double?

    /// Call from the video queue only.
    func process(pose: BodyPose, zones: [DrumZone]) -> [HitEvent] {
        let s = sensitivity
        let rawScale = Double(pose.bodyScale)
        let scale = smoothedScale.map { 0.9 * $0 + 0.1 * rawScale } ?? rawScale
        smoothedScale = scale

        var hits: [HitEvent] = []
        for limb in Limb.allCases {
            guard let point = pose.strikePoints[limb] else {
                trackers[limb] = nil
                continue
            }
            let isHand = limb.kind == .hand
            let start = (isHand ? handStartSpeed : footStartSpeed) / s
            let maxSpeed = isHand ? handMaxSpeed : footMaxSpeed
            let minTravel = (isHand ? handMinTravel : footMinTravel) / s

            var tracker = trackers[limb] ?? StrokeTracker()
            let stroke = tracker.update(point: point, time: pose.timestamp, bodyScale: scale,
                                        startSpeed: start, maxSpeed: maxSpeed, minTravel: minTravel)
            trackers[limb] = tracker

            if let stroke, let zone = zone(at: stroke.point, for: limb.kind, in: zones) {
                hits.append(HitEvent(piece: zone.piece, velocity: stroke.velocity,
                                     point: stroke.point, limb: limb))
            }
        }
        return hits
    }

    func reset() {
        trackers.removeAll()
        smoothedScale = nil
    }

    private func zone(at point: CGPoint, for kind: LimbKind, in zones: [DrumZone]) -> DrumZone? {
        zones
            .filter { $0.piece.playedBy == kind && $0.rect.insetBy(dx: -0.01, dy: -0.01).contains(point) }
            .min { distance($0.rect.center, point) < distance($1.rect.center, point) }
    }

    private func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat {
        hypot(a.x - b.x, a.y - b.y)
    }
}

/// Tracks the vertical motion of one limb.
struct StrokeTracker {
    private var lastPoint: CGPoint?
    private var lastTime: TimeInterval = 0
    private var smoothedVY: Double = 0
    private var inStroke = false
    private var peakSpeed: Double = 0
    private var lowestPoint: CGPoint = .zero
    private var strokeTopY: CGFloat = 0
    private var recent: [(time: TimeInterval, y: CGFloat)] = []
    private var lastHitTime: TimeInterval = -.infinity

    /// Minimum gap between two hits from the same limb.
    private let refractory: TimeInterval = 0.07

    mutating func update(point: CGPoint, time: TimeInterval, bodyScale: Double,
                         startSpeed: Double, maxSpeed: Double,
                         minTravel: Double) -> (point: CGPoint, velocity: Float)? {
        recent.append((time, point.y))
        recent.removeAll { time - $0.time > 0.3 }
        defer {
            lastPoint = point
            lastTime = time
        }
        guard let last = lastPoint else { return nil }

        let dt = time - lastTime
        guard dt > 0.001, dt < 0.15 else {
            // Dropped frames: start fresh rather than computing a bogus speed.
            inStroke = false
            smoothedVY = 0
            return nil
        }

        // Positive = moving down the screen.
        let vy = Double(point.y - last.y) / dt / max(bodyScale, 0.05)
        smoothedVY = 0.65 * vy + 0.35 * smoothedVY

        if smoothedVY > startSpeed {
            if !inStroke {
                inStroke = true
                peakSpeed = 0
                lowestPoint = point
                // Highest point of the last 0.3 s = where the stroke started.
                strokeTopY = recent.map(\.y).min() ?? point.y
            }
            peakSpeed = max(peakSpeed, smoothedVY)
            if point.y > lowestPoint.y { lowestPoint = point }
            return nil
        }

        guard inStroke else { return nil }
        if point.y > lowestPoint.y { lowestPoint = point }

        // The stroke has braked hard or reversed: that's the impact.
        guard smoothedVY < peakSpeed * 0.25 else { return nil }
        inStroke = false

        guard Double(lowestPoint.y - strokeTopY) / max(bodyScale, 0.05) >= minTravel else { return nil }
        guard time - lastHitTime > refractory else { return nil }
        lastHitTime = time

        let normalized = (peakSpeed - startSpeed) / max(maxSpeed - startSpeed, 0.01)
        let velocity = Float(0.15 + 0.85 * min(max(normalized, 0), 1))
        return (lowestPoint, velocity)
    }
}
