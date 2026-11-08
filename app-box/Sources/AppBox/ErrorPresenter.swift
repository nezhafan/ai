import Foundation

enum AppBoxError: LocalizedError {
    case invalidApplication
    case missingApplication
    case itemNotFound

    var errorDescription: String? {
        switch self {
        case .invalidApplication:
            return "请选择一个有效的 .app 应用。"
        case .missingApplication:
            return "该 App 已被移动或删除，请重新定位。"
        case .itemNotFound:
            return "要编辑的条目已不存在。"
        }
    }
}

extension Error {
    var appBoxDescription: String {
        (self as? LocalizedError)?.errorDescription ?? localizedDescription
    }
}
