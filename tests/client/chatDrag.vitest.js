import { describe, expect, it } from "vitest";
import { useChatDrag } from "../../src/components/mercbot/useChatDrag.js";

// Drag and drop in the chat list: the pinned chats' tiles reorder with a live preview and the drop sends the new order;
// a row dropped on another group moves to that section, or to Unassigned, and one dropped where it is sends nothing.
const dragEvent = () => ({ dataTransfer: { setData() {}, setDragImage() {} } });
const KITCHEN = { id: "1", sectionId: null };
const GARDEN = { id: "2", sectionId: "s1" };
const model = () => ({
  tiles: [{ id: "7" }, { id: "8" }, { id: "9" }],
  groups: [{ key: "unassigned", kind: "unassigned", chats: [KITCHEN] }, { key: "s1", kind: "section", section: { id: "s1" }, chats: [GARDEN] }]
});

function dragging() {
  const sent = [];
  return { sent, drag: useChatDrag({ model, command: (name, args) => sent.push([name, args]), titleOf: () => "Chat" }) };
}

describe("dragging in the chat list", () => {
  it("previews a tile's new place as it passes the others, and the drop sends that order", () => {
    const { sent, drag } = dragging();
    drag.startTileDrag(dragEvent(), { id: "7" });
    drag.overTile({ id: "8" });
    expect(drag.tiles.value.map((tile) => tile.id)).toEqual(["8", "7", "9"]);
    drag.overTile({ id: "9" });
    expect(drag.tiles.value.map((tile) => tile.id)).toEqual(["8", "9", "7"]);
    drag.dropTiles();
    expect(sent).toEqual([["reorderPins", { chatIds: ["8", "9", "7"] }]]);
    expect([drag.tileOrder.value, drag.draggingChatId.value]).toEqual([null, ""]);
  });

  it("moves a row dropped on another group to its section, or to Unassigned, and sends nothing for its own group", () => {
    const { sent, drag } = dragging();
    for (const [chat, group] of [[KITCHEN, model().groups[1]], [GARDEN, model().groups[0]], [GARDEN, model().groups[1]]]) {
      drag.draggingChatId.value = chat.id;
      drag.dropOnGroup(group);
    }
    expect(sent).toEqual([["moveChat", { chatId: "1", sectionId: "s1" }], ["moveChat", { chatId: "2", sectionId: null }]]);
  });
});
