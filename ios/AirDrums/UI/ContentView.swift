import SwiftUI

struct ContentView: View {
    @StateObject private var model = AirDrumsModel()

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            CameraPreview(previewLayer: model.camera.previewLayer)
                .ignoresSafeArea()
            KitOverlay(model: model)
                .ignoresSafeArea()
            ControlsView(model: model)
        }
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
        .onAppear {
            UIApplication.shared.isIdleTimerDisabled = true
            model.start()
        }
        .onDisappear {
            UIApplication.shared.isIdleTimerDisabled = false
            model.stop()
        }
    }
}

struct ControlsView: View {
    @ObservedObject var model: AirDrumsModel

    var body: some View {
        VStack {
            HStack(alignment: .top) {
                stats
                Spacer()
                buttons
            }
            Spacer()
            if let message = model.message {
                Text(message)
                    .font(.callout.weight(.semibold))
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(.ultraThinMaterial, in: Capsule())
                    .transition(.opacity)
            }
            if model.isEditing { editPanel }
        }
        .padding()
        .animation(.easeInOut(duration: 0.2), value: model.message)
        .animation(.easeInOut(duration: 0.2), value: model.isEditing)
    }

    private var stats: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(Int(model.fps)) fps")
            Text(String(format: "%.0f ms vision", model.processingMs))
            Text(model.pose == nil ? "No player found" : "Tracking")
                .foregroundStyle(model.pose == nil ? .orange : .green)
        }
        .font(.caption.monospacedDigit())
        .padding(8)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 10))
    }

    private var buttons: some View {
        HStack(spacing: 10) {
            iconButton(model.showSkeleton ? "figure.stand" : "figure.stand.line.dotted.figure.stand") {
                model.showSkeleton.toggle()
            }
            iconButton("arrow.triangle.2.circlepath.camera") { model.switchCamera() }
            iconButton(model.isEditing ? "checkmark" : "slider.horizontal.3") {
                model.isEditing.toggle()
            }
        }
    }

    private var editPanel: some View {
        HStack(spacing: 16) {
            Button { model.autoFitKit() } label: {
                Label("Fit kit to me", systemImage: "wand.and.stars")
            }
            Button(role: .destructive) { model.resetKit() } label: {
                Label("Reset", systemImage: "arrow.counterclockwise")
            }
            Divider().frame(height: 24)
            Image(systemName: "tortoise")
            Slider(value: $model.sensitivity, in: 0.5...2.5)
                .frame(maxWidth: 240)
            Image(systemName: "hare")
            Text("Drag zones to move, use the corner handle to resize")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .padding(12)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
    }

    private func iconButton(_ systemName: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.title3)
                .frame(width: 44, height: 44)
                .background(.ultraThinMaterial, in: Circle())
        }
        .foregroundStyle(.white)
    }
}
