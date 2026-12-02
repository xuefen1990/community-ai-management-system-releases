import Foundation

// Use a native file bookmark: the vendored encoder can produce a bookmark that
// Finder cannot resolve for a volume with a Chinese name.
guard CommandLine.arguments.count == 3 else { fatalError("Pass background and output bookmark paths") }
let background = URL(fileURLWithPath: CommandLine.arguments[1])
let data = try background.bookmarkData(options: .minimalBookmark,
    includingResourceValuesForKeys: nil, relativeTo: nil)
var stale = false
let resolved = try URL(resolvingBookmarkData: data, options: [.withoutUI, .withoutMounting],
    relativeTo: nil, bookmarkDataIsStale: &stale)
guard !stale && resolved.standardizedFileURL == background.standardizedFileURL else {
    fatalError("Installer background bookmark does not resolve to its image")
}
try data.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
