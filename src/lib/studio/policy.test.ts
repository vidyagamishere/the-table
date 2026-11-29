import assert from "node:assert/strict";
import test from "node:test";
import { decideSpeech, isBackchannel } from "./policy.ts";

const base = {
  cohostName: "Chitti",
  chatty: 3,
  jumpIn: false,
  held: false,
  msSinceCohostSpoke: 60_000,
};

test("backchannel does not wake the co-host", () => {
  assert.equal(isBackchannel("Yeah, totally."), true);
  const decision = decideSpeech({ ...base, text: "Yeah, totally." });
  assert.equal(decision.speak, false);
  assert.equal(decision.reason, "backchannel");
});

test("a close pronunciation of the name still gets a reply", () => {
  const decision = decideSpeech({ ...base, text: "Chitto, jump in" });
  assert.equal(decision.speak, true);
  assert.equal(decision.reason, "addressed");
});

test("hold blocks a direct question until jump-in", () => {
  const held = decideSpeech({ ...base, text: "Chitti?", held: true });
  assert.equal(held.reason, "held");
  const jumped = decideSpeech({ ...base, text: "", held: true, jumpIn: true });
  assert.equal(jumped.reason, "jump-in");
});

test("a quiet setting ignores a hanging question", () => {
  const decision = decideSpeech({
    ...base,
    chatty: 2,
    text: "So is the album actually finished?",
  });
  assert.equal(decision.reason, "quiet-setting");
});

test("cooldown blocks a second unsolicited reply", () => {
  const decision = decideSpeech({
    ...base,
    text: "Is that fair?",
    msSinceCohostSpoke: 4_000,
  });
  assert.equal(decision.reason, "cooldown");
});
