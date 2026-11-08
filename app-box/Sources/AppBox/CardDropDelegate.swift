import AppBoxCore
import SwiftUI

struct CardDropDelegate: DropDelegate {
    let targetItem: AppItem
    let store: LibraryStore
    @Binding var draggedID: UUID?

    func dropEntered(info: DropInfo) {
        guard let draggedID, draggedID != targetItem.id else { return }
        try? store.moveItem(id: draggedID, before: targetItem.id)
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        DropProposal(operation: .move)
    }

    func performDrop(info: DropInfo) -> Bool {
        draggedID = nil
        return true
    }
}
