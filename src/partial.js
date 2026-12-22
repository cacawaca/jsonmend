import { mend } from './mend.js';
import { Unmendable } from './mender.js';

/**
 * For streamed answers: push the pieces as they arrive and read `value` whenever you want to show something.
 * While valid JSON is still arriving, every string is the beginning of the final string, arrays only grow, and a
 * number or literal appears once it is finished.
 */
export class PartialParser {
  #text = '';
  #result = null;

  push(piece) {
    this.#text += piece;
    this.#result = null;
    return this;
  }

  // The text is read again on demand, so ask for `value` as often as you render, not for every token.
  #read() {
    if (this.#result) return this.#result;
    try {
      this.#result = mend(this.#text, { partial: true });
    } catch (error) {
      if (!(error instanceof Unmendable)) throw error;
      this.#result = { value: undefined, complete: false, repairs: [] };
    }
    return this.#result;
  }

  get text() { return this.#text; }
  /** What is known so far; undefined before any JSON has arrived. */
  get value() { return this.#read().value; }
  /** True once the JSON is closed. */
  get complete() { return this.#read().complete; }

  /** Call at the end: mends the whole text and reports the repairs, like mend(). */
  finish(options) { return mend(this.#text, options); }
}
