import SwiftUI

/// Draws the drum zones and the tracked skeleton on top of the camera image.
struct KitOverlay: View {
    @ObservedObject var model: AirDrumsModel

    var body: some View {
        GeometryReader { geo in
            let canvas = aspectFitRect(imageSize: model.imageSize, in: geo.size)
            ZStack(alignment: .topLeading) {
                ForEach($model.zones) { $zone in
                    ZoneView(zone: $zone,
                             canvas: canvas,
                             isEditing: model.isEditing,
                             hitCount: model.hitCounts[zone.piece] ?? 0,
                             onCommit: model.saveZones)
                }
                if model.showSkeleton, let pose = model.pose {
                    SkeletonView(pose: pose, canvas: canvas)
                        .allowsHitTesting(false)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
        }
    }
}

struct ZoneView: View {
    @Binding var zone: DrumZone
    let canvas: CGRect
    let isEditing: Bool
    let hitCount: Int
    let onCommit: () -> Void

    @State private var flash: Double = 0
    @State private var moveStart: CGRect?
    @State private var resizeStart: CGRect?

    var body: some View {
        let r = canvas.rect(zone.rect)
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)

        shape
            .fill(zone.piece.color.opacity(0.15 + 0.6 * flash))
            .overlay(shape.stroke(zone.piece.color.opacity(0.9),
                                  style: StrokeStyle(lineWidth: isEditing ? 3 : 2, dash: isEditing ? [8, 5] : [])))
            .overlay(
                Text(zone.piece.displayName)
                    .font(.caption.weight(.bold))
                    .foregroundStyle(.white)
                    .shadow(color: .black, radius: 2)
            )
            .overlay(alignment: .bottomTrailing) {
                if isEditing { resizeHandle }
            }
            .frame(width: r.width, height: r.height)
            .scaleEffect(1 + 0.08 * flash)
            .position(x: r.midX, y: r.midY)
            .gesture(moveGesture)
            .allowsHitTesting(isEditing)
            .onChange(of: hitCount) { _, _ in
                withAnimation(.easeOut(duration: 0.03)) {
                    flash = 1
                } completion: {
                    withAnimation(.easeOut(duration: 0.3)) { flash = 0 }
                }
            }
    }

    private var resizeHandle: some View {
        Circle()
            .fill(.white)
            .overlay(Image(systemName: "arrow.up.left.and.arrow.down.right")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(.black))
            .frame(width: 26, height: 26)
            .offset(x: 9, y: 9)
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        let start = resizeStart ?? zone.rect
                        if resizeStart == nil { resizeStart = start }
                        var r = start
                        r.size.width = start.width + value.translation.width / canvas.width
                        r.size.height = start.height + value.translation.height / canvas.height
                        zone.rect = r.clampedToUnit()
                    }
                    .onEnded { _ in
                        resizeStart = nil
                        onCommit()
                    }
            )
    }

    private var moveGesture: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                let start = moveStart ?? zone.rect
                if moveStart == nil { moveStart = start }
                var r = start
                r.origin.x = start.origin.x + value.translation.width / canvas.width
                r.origin.y = start.origin.y + value.translation.height / canvas.height
                zone.rect = r.clampedToUnit()
            }
            .onEnded { _ in
                moveStart = nil
                onCommit()
            }
    }
}

struct SkeletonView: View {
    let pose: BodyPose
    let canvas: CGRect

    var body: some View {
        Canvas { context, _ in
            var bones = Path()
            for (a, b) in BodyPose.bones {
                guard let pa = pose.joints[a], let pb = pose.joints[b] else { continue }
                bones.move(to: canvas.point(pa))
                bones.addLine(to: canvas.point(pb))
            }
            context.stroke(bones, with: .color(.white.opacity(0.6)), lineWidth: 3)

            for p in pose.joints.values {
                let c = canvas.point(p)
                context.fill(Path(ellipseIn: CGRect(x: c.x - 3, y: c.y - 3, width: 6, height: 6)),
                             with: .color(.white.opacity(0.8)))
            }

            // Strike points: where each limb actually "hits".
            for (limb, p) in pose.strikePoints {
                let c = canvas.point(p)
                let dot = Path(ellipseIn: CGRect(x: c.x - 9, y: c.y - 9, width: 18, height: 18))
                context.fill(dot, with: .color(limb.color))
                context.stroke(dot, with: .color(.black.opacity(0.6)), lineWidth: 2)
            }
        }
    }
}
