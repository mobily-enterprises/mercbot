import { computerApi } from "./computerApi.js";

// A chat's computer switched on and off by the person (plan items 10 and 12): from the small screen's peek in amazing
// mode, and wherever else the shell turns it. Turn on wakes it, clearing its turned-off mark; Turn off is direct, said in
// a notice whose Turn on undoes it; a refusal (someone else is using it, 409 computer_driven) is said in the server's
// own words.

/**
 * @param {{ notify: (message: string, action?: { label: string, handler: () => unknown }) => void,
 *   reportFailure: (message: string, cause: unknown) => void }} shell
 */
export function createComputerPower({ notify, reportFailure }) {
  /** @param {string} chatId */
  function turnOn(chatId) {
    return computerApi.wake(chatId).catch((error) => reportFailure("The computer didn't turn on. Try again.", error));
  }
  /** @param {string} chatId */
  function turnOff(chatId) {
    return computerApi.sleep(chatId).then(
      () => notify("Turned the computer off.", { label: "Turn on", handler: () => turnOn(chatId) }),
      (error) => reportFailure("The computer didn't turn off. Try again.", error)
    );
  }
  return Object.freeze({
    turnOn,
    turnOff
  });
}
