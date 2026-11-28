import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sumTranscriptUsage } from "../../src/quota/transcript.js";

describe("sumTranscriptUsage", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-transcript-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("sums the 4 usage fields across assistant-turn lines, ignoring other entry types and extra fields", () => {
    const transcriptPath = join(dir, "session.jsonl");
    const lines = [
      // real assistant-turn shape: usage nested under message.usage, with extra fields to ignore
      JSON.stringify({
        type: "assistant",
        message: {
          role: "assistant",
          usage: {
            input_tokens: 2,
            output_tokens: 779,
            cache_creation_input_tokens: 41718,
            cache_read_input_tokens: 43267,
            output_tokens_details: { thinking_tokens: 412 },
            cache_creation: { ephemeral_1h_input_tokens: 41718, ephemeral_5m_input_tokens: 0 },
            service_tier: "standard",
          },
        },
      }),
      // a user-turn line: no usage at all
      JSON.stringify({
        type: "user",
        message: { role: "user", content: [{ type: "text", text: "do the thing" }] },
      }),
      // a second assistant-turn line
      JSON.stringify({
        type: "assistant",
        message: {
          role: "assistant",
          usage: {
            input_tokens: 10,
            output_tokens: 5,
            cache_creation_input_tokens: 100,
            cache_read_input_tokens: 200,
          },
        },
      }),
      // malformed / non-JSON line
      "not valid json at all {{{",
      // a line with type assistant but no message.usage shape at all
      JSON.stringify({ type: "assistant", message: { role: "assistant" } }),
    ];
    writeFileSync(transcriptPath, `${lines.join("\n")}\n`, "utf8");

    const result = sumTranscriptUsage(transcriptPath);

    expect(result).toEqual({
      input_tokens: 12,
      output_tokens: 784,
      cache_creation_input_tokens: 41818,
      cache_read_input_tokens: 43467,
    });
  });

  it("dedupes repeated lines for the same turn by message.id, counting each turn once (I2)", () => {
    const transcriptPath = join(dir, "session.jsonl");
    // Simulates one turn written across 3 transcript lines (thinking block,
    // text block, tool_use block), all carrying the SAME message.id and the
    // SAME cumulative usage object, followed by a second, genuinely
    // different turn.
    const turnOneLine = JSON.stringify({
      type: "assistant",
      message: {
        id: "msg_turn_one",
        role: "assistant",
        usage: {
          input_tokens: 10,
          output_tokens: 20,
          cache_creation_input_tokens: 30,
          cache_read_input_tokens: 40,
        },
      },
    });
    const turnTwoLine = JSON.stringify({
      type: "assistant",
      message: {
        id: "msg_turn_two",
        role: "assistant",
        usage: {
          input_tokens: 1,
          output_tokens: 2,
          cache_creation_input_tokens: 3,
          cache_read_input_tokens: 4,
        },
      },
    });
    const lines = [turnOneLine, turnOneLine, turnOneLine, turnTwoLine];
    writeFileSync(transcriptPath, `${lines.join("\n")}\n`, "utf8");

    const result = sumTranscriptUsage(transcriptPath);

    // 2 turns' worth of usage, not 3x the first turn plus the second.
    expect(result).toEqual({
      input_tokens: 11,
      output_tokens: 22,
      cache_creation_input_tokens: 33,
      cache_read_input_tokens: 44,
    });
  });

  it("returns all-zero totals when the file does not exist", () => {
    const result = sumTranscriptUsage(join(dir, "missing.jsonl"));

    expect(result).toEqual({
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    });
  });

  it("does not throw and returns zeros for an empty file", () => {
    const transcriptPath = join(dir, "empty.jsonl");
    writeFileSync(transcriptPath, "", "utf8");

    expect(() => sumTranscriptUsage(transcriptPath)).not.toThrow();
    expect(sumTranscriptUsage(transcriptPath)).toEqual({
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    });
  });

  it("tolerates a usage field with the wrong type (not an object) without crashing", () => {
    const transcriptPath = join(dir, "wrong-type.jsonl");
    const lines = [
      JSON.stringify({ type: "assistant", message: { usage: "not-an-object" } }),
      JSON.stringify({ type: "assistant", message: { usage: null } }),
      JSON.stringify({ type: "assistant", message: null }),
      JSON.stringify({ type: "assistant" }),
      JSON.stringify(null),
      JSON.stringify(42),
      JSON.stringify("just a string line"),
      JSON.stringify({
        type: "assistant",
        message: { usage: { input_tokens: 7, output_tokens: 3 } },
      }),
    ];
    writeFileSync(transcriptPath, `${lines.join("\n")}\n`, "utf8");

    expect(() => sumTranscriptUsage(transcriptPath)).not.toThrow();
    expect(sumTranscriptUsage(transcriptPath)).toEqual({
      input_tokens: 7,
      output_tokens: 3,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    });
  });
});
