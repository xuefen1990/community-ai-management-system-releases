import AppKit
import Foundation

// Installer artwork is drawn natively so the layout and Chinese instructions
// stay reproducible without editing the application's approved logo.
guard CommandLine.arguments.count == 2 else { fatalError("Pass the output PNG path") }
let size = NSSize(width: 640, height: 420)
let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1280, pixelsHigh: 840,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
bitmap.size = size
NSGraphicsContext.current!.cgContext.scaleBy(x: 2, y: 2)
NSColor(calibratedRed: 0.96, green: 0.98, blue: 0.97, alpha: 1).setFill()
NSBezierPath(rect: NSRect(origin: .zero, size: size)).fill()
let green = NSColor(calibratedRed: 0.08, green: 0.40, blue: 0.30, alpha: 1)
func text(_ value: String, y: CGFloat, font: NSFont, color: NSColor) {
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = .center
    (value as NSString).draw(in: NSRect(x: 24, y: y, width: 592, height: 32),
        withAttributes: [.font: font, .foregroundColor: color, .paragraphStyle: paragraph])
}
text("村居AI管理系统", y: 351, font: .systemFont(ofSize: 25, weight: .semibold), color: green)
text("拖拽即可安装", y: 322, font: .systemFont(ofSize: 14), color: .secondaryLabelColor)
let arrow = NSBezierPath()
arrow.move(to: NSPoint(x: 286, y: 270))
arrow.line(to: NSPoint(x: 354, y: 270))
arrow.move(to: NSPoint(x: 336, y: 288))
arrow.line(to: NSPoint(x: 354, y: 270))
arrow.line(to: NSPoint(x: 336, y: 252))
arrow.lineWidth = 6
arrow.lineCapStyle = .round
arrow.lineJoinStyle = .round
green.setStroke()
arrow.stroke()
// Keep the instructions visible even when Finder retains the user's global
// tab/path/status bars on a read-only mounted volume.
text("将左侧应用拖到右侧“应用程序”文件夹，即可完成安装。", y: 142,
    font: .systemFont(ofSize: 15, weight: .medium), color: green)
text("安装完成后，请从“应用程序”中打开。", y: 118,
    font: .systemFont(ofSize: 13), color: .secondaryLabelColor)
NSGraphicsContext.restoreGraphicsState()
guard let png = bitmap.representation(using: .png, properties: [:]) else { fatalError("PNG rendering failed") }
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
