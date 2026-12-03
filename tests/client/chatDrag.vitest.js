import { afterEach, describe, expect, it, vi } from "vitest";
import { useChatDrag } from "../../src/components/mercbot/useChatDrag.js";

// Drag and drop in the chat list: the pinned chats reorder with a live preview, rooms among rooms and direct chats among
// direct chats (D-207), and the drop sends every pin's new order;
// a row dropped on another group moves to that section, or to Unassigned, and one dropped where it is sends nothing.
afterEach(() => vi.unstubAllGlobals());

const dragEvent = () => ({ dataTransfer: { setData() {}, setDragImage() {} } });
const KITCHEN = { id: "1", sectionId: null };
const GARDEN = { id: "2", sectionId: "s1" };
const ROOM = { id: "6" };
const model = () => ({
  pins: [{ id: "7", directBotId: "b1" }, ROOM, { id: "8", directBotId: "b2" }, { id: "9", directBotId: "b3" }],
  tiles: [{ id: "7", directBotId: "b1" }, { id: "8", directBotId: "b2" }, { id: "9", directBotId: "b3" }],
  rooms: { pinned: [ROOM] },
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
    drag.overTile({ id: "8", directBotId: "b2" });
    expect(drag.tiles.value.map((tile) => tile.id)).toEqual(["8", "7", "9"]);
    drag.overTile(ROOM);
    drag.overTile({ id: "9", directBotId: "b3" });
    expect(drag.tiles.value.map((tile) => tile.id)).toEqual(["8", "9", "7"]);
    drag.dropTiles();
    expect(sent, "the pinned room kept its place among the pins").toEqual([["reorderPins", { chatIds: ["6", "8", "9", "7"] }]]);
    expect([drag.tileOrder.value, drag.draggingChatId.value]).toEqual([null, ""]);
  });

  // A room's name is anyone's in it to choose: the picture under the pointer shows it as words, never as markup.
  it("shows a dragged row's name as text under the pointer", () => {
    const element = () => {
      const node = { children: {}, set innerHTML(html) { node.markup = html; node.children = { span: element(), b: element() }; } };
      node.querySelector = (tag) => node.children[tag];
      node.remove = () => {};
      return node;
    };
    vi.stubGlobal("document", { createElement: element, body: { appendChild() {} } });
    const name = '<img src=x onerror="alert(1)">';
    const pictured = [];
    const drag = useChatDrag({ model, command() {}, titleOf: () => name });
    drag.startRowDrag({ dataTransfer: { setData() {}, setDragImage: (ghost) => pictured.push(ghost) } }, KITCHEN);
    const [ghost] = pictured;
    expect([ghost.markup, ghost.children.span.textContent, ghost.children.b.textContent]).toEqual(["<span></span><b></b>", "<", name]);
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
