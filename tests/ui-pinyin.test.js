import { test } from "node:test";
import assert from "node:assert/strict";
import { pinyinParts } from "../web/js/ui.js";

const show = (text) => pinyinParts(text).map((p) => p.text + (p.tone || "")).join("|");

test("pinyinParts splits marked pinyin into syllables with their tones", () => {
  assert.equal(show("nǐhǎo"), "nǐ3|hǎo3");
  assert.equal(show("nǐ hǎo!"), "nǐ3| |hǎo3|!");
  assert.equal(show("Xī'ān"), "Xī1|'|ān1");
  assert.equal(show("zhōngguó"), "zhōng1|guó2");
  assert.equal(show("māma"), "mā1|ma5");
  assert.equal(show("nǎr"), "nǎr3");
  assert.equal(show("nǚ'ér"), "nǚ3|'|ér2");
  assert.equal(show("Běijīng"), "Běi3|jīng1");
});

test("pinyinParts leaves unmarked and non-pinyin text uncoloured", () => {
  assert.equal(show("ma"), "ma");
  assert.equal(show("hello"), "hello");
  assert.equal(show(""), "");
});
