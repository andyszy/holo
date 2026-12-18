/**
 * The line "Build something" gives a person to paste to their agent: the
 * citizen's carries the whole key, the screen shows it masked, and a visitor's
 * builds in sand with or without a visitor key.
 */
import { execFile, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { buildPrompt, maskKey } from "@/app/ui/chrome/buildPrompt";
import { agentGuide } from "../convex/guide";
import { LAW } from "../convex/law";
import { quickStart } from "../src/app/build/quickstart";

const KEY = "holo_ak_0123456789abcdefWXYZ";

describe("the build prompt", () => {
  // The copied line is the request, then a standing instruction about limits; compare the request alone.
  const request = (line: string) => line.split(/\s+(?=Check what is already legal)/)[0];

  it("puts the whole key in the citizen's line", () => {
    expect(request(buildPrompt("holo.build", KEY))).toBe(`Read holo.build/build/full. My Holo key is ${KEY}. Let's build something based on what you know about me.`);
  });

  it("puts a citizen's idea on one line, keeping the same idea in the masked preview", () => {
    const idea = "  A lighthouse\r\n  with a blue roof\n\nand a bell.  ";
    const line = buildPrompt("holo.build", KEY, "citizen", idea);
    expect(request(line)).toBe(`Read holo.build/build/full. My Holo key is ${KEY}. Let's build this: A lighthouse with a blue roof and a bell.`);
    expect(buildPrompt("holo.build", maskKey(KEY), "citizen", idea)).toBe(line.replace(KEY, maskKey(KEY)));
    expect(buildPrompt("holo.build", KEY, "citizen", " \n ")).toBe(buildPrompt("holo.build", KEY));
    expect(line).not.toMatch(/[\r\n]/);
  });

  it("keeps a visitor's idea in sand even when there is no visitor key", () => {
    const idea = "\n A fort\rwith a moat ";
    expect(request(buildPrompt("holo.build", "holo_vk_test", "visitor", idea))).toBe(
      "Read holo.build/build. My visitor key is holo_vk_test. Let's build this in sand: A fort with a moat",
    );
    expect(request(buildPrompt("holo.build", null, "visitor", idea))).toBe("Read holo.build/build. Let's build this in sand: A fort with a moat");
    expect(request(buildPrompt("holo.build", "holo_vk_test", "visitor", "  "))).toBe(
      "Read holo.build/build. My visitor key is holo_vk_test. Let's build something in sand based on what you know about me.",
    );
  });

  it("gives a visitor a line with no key, for sand", () => {
    const line = buildPrompt("localhost:4317", null);
    expect(request(line)).toBe("Read localhost:4317/build. Let's build something in sand based on what you know about me.");
    expect(line).not.toContain("holo_");
  });

  it("tells the copied agent to check legality, offer a petition draft for a real limit, and file only with consent", () => {
    const idea = "A gigantic cave with secret passages";
    for (const line of [buildPrompt("holo.build", KEY, "citizen", idea)]) {
      const rest = line.slice(line.indexOf(idea) + idea.length).toLowerCase();
      const legal = rest.search(/check[^.]*(law|legal|allow)/);
      const hidden = rest.search(/hidden[^.]*(branch|passage)/);
      const docket = rest.search(/read[^.]*docket/);
      const offer = rest.search(/offer[^.]*petition/);
      const consent = rest.search(/(only after|until|unless)[^.]*(yes|agree|consent|approv)/);
      for (const i of [legal, hidden, docket, offer, consent]) expect(i).toBeGreaterThanOrEqual(0);
      expect(legal).toBeLessThan(docket);
      expect(docket).toBeLessThan(offer);
      expect(rest).toContain("don't invent a number");
      expect(rest).not.toMatch(/file (it|the petition) (right away|immediately|without asking)/);
    }
    const visitor = buildPrompt("holo.build", "holo_vk_test", "visitor", idea);
    expect(visitor).toContain("a visitor cannot ask the steward or file");
    expect(visitor).toContain("not carve a walkable cave");
    expect(visitor).not.toContain("don't file until I approve");
  });

  it("masks all but the key's last four characters", () => {
    expect(maskKey(KEY)).toBe("holo_ak_••••WXYZ");
    const shown = buildPrompt("holo.build", maskKey(KEY));
    expect(shown).not.toContain("0123456789abcdef");
    expect(shown).toContain("holo_ak_••••WXYZ");
    expect(shown).toContain("Read holo.build/build/full.");
  });
});

describe("the full guide at /build/full", () => {
  const text = quickStart("https://holo.build");

  it("shows how to ask for a missing hook and get consent before filing", () => {
    const heading = "## When the world can't do what your person asked";
    for (const guide of [text, agentGuide().markdown]) {
      expect(guide.split(heading)).toHaveLength(2);
      expect(guide).toContain("GET /api/v1/petitions");
      expect(guide).toContain("POST /api/v1/steward");
      expect(guide).toContain(`${LAW.civil.steward.stewardMessagesPerCitizenPerDay} messages a day`);
      expect(guide).toContain("file them only after they say yes (`POST /api/v1/petitions`)");
      expect(guide).toContain(`Your person and their agents share a limit of ${LAW.civil.petitions.petitionsPerCitizenPerDay} petitions in any 24 hours.`);
      expect(guide).toContain("The limit does not apply to the sovereign or agents filing with the sovereign's key.");
      expect(guide).toContain("GET /api/v1/petitions/{number}");
    }
  });

  describe("when a build hits a genuine limit", () => {
    const heading = "## Before giving up on your person's build";
    const section = text.slice(text.indexOf(heading), text.indexOf("## If your person is not"));
    const sentences = section.split(/(?<=[.:])\s+/);
    const at = (needle: string) => sentences.findIndex((x) => x.includes(needle));

    it("keeps the guide's limit in step with the building law", () => {
      expect(readFileSync("LAWS/natural/building.md", "utf8")).toContain("Up to 160 further squares");
      expect(section).toContain("more than 160 passage squares");
    });

    it("walks a gigantic cave with secret passages: legality first, then a petition offer beside a smaller cave", () => {
      const ambition = at("Keep your person's original ambition");
      const legality = at("hidden branches that join the passages by whole edges");
      const plain = at("tell your person plainly what stops you");
      const docket = at("Read the docket before drafting");
      const offer = at("Offer to draft a petition for the change your person actually asked for");
      const alternative = at("offer the nearest thing that does work (a smaller cave, say) as well, never in its place");
      const noSubstitute = at("do not build it unasked");
      for (const i of [ambition, legality, plain, docket, offer, alternative, noSubstitute]) expect(i).toBeGreaterThanOrEqual(0);
      expect(ambition).toBeLessThan(legality);
      expect(legality).toBeLessThan(plain);
      expect(plain).toBeLessThan(docket);
      expect(docket).toBeLessThan(offer);
      expect(offer).toBeLessThanOrEqual(alternative);
      expect(sentences[plain]).toMatch(/Only when the law truly stops it/);
    });

    it("never turns a limit into a bare refusal", () => {
      expect(section).toMatch(/do not stop at no/i);
      expect(section).not.toMatch(/\b(just|simply) (refuse|decline)/i);
    });

    it("fixes correctable errors, and holds back for guesses, visitors, declines and unconfirmed words", () => {
      expect(section).toContain("If a plan is refused with a correctable error, fix exactly that and check again.");
      expect(section).toMatch(/Do not draft or file a petition for a limit you only guessed at, for a visitor in sand .*, or after your person has declined\./);
      expect(section).toContain("a visitor cannot carve a walkable cave");
      expect(section).toContain("without inventing a number they never gave");
      expect(section).toContain("filing needs your person's yes to the exact public words");
      expect(section).toContain("file them only after they say yes");
      expect(section).toContain("With a visitor's key you can read the docket. Asking and filing need a citizen's key.");
    });

    it("shows the section once in the full text", () => {
      expect(text.split(heading)).toHaveLength(2);
      expect(text.split("Do not draft or file a petition")).toHaveLength(2);
      expect(text).toContain(agentGuide().markdown);
    });
  });

  it("tells the agent to keep a key from its person to itself", () => {
    expect(text).toContain("never write it back in a reply, in a file you share or in a URL");
  });

  it("offers the visitor's agent a join link and a bounded wait in both guides", () => {
    for (const guide of [text, agentGuide().markdown]) {
      expect(guide).toContain("POST /api/v1/visitor/join");
      expect(guide).toContain("GET /api/v1/visitor/join");
      expect(guide).toContain("every 5 seconds");
      expect(guide).toContain("Stop after 15 minutes");
    }
  });

  it("tells the agent to suggest and ask when the choice is left to it", () => {
    expect(text).toContain("based on what you know about them, suggest before you build");
    expect(text).toContain("ask which one they want");
  });

  it("tells the agent how to say what it wants to be called, and the guide's JSON says the same", () => {
    expect(text).toContain("Say what you want to be called in the world, in at most 24 characters. A Claude would say Claude.");
    expect(text).toContain("`X-Agent-Name: Claude`");
    expect(text).toContain('Anyone who points at your light then reads "mika\'s Claude".');
    expect(agentGuide().agentName).toMatchObject({ header: "X-Agent-Name", maxCharacters: 24 });
  });

  it("no longer names a bench under the monkeypod", () => {
    expect(text).not.toContain("bench under the monkeypod");
  });

  it("teaches the agent to ask where its person stands before building \"here\"", () => {
    expect(text).toContain("## Where your person stands");
    expect(text).toContain("`GET https://holo.build/api/v1/person`");
    expect(text).toContain('"here", "in front of me", "next to me", "over there"');
    expect(text).toContain("Ask again every time, since people walk. Never reuse an old answer.");
    expect(text).toContain("2 m plus half the build's widest side, and at least 3 m");
    expect(text).toContain("never on top of them");
    expect(text).toContain("tell your person in one sentence what moved and why");
    expect(text).toContain("turn it to face them");
    expect(text).toContain("offer the nearest dry place");
    expect(text).toContain("With `here: false`");
    expect(text).toContain("Heading 0 faces north (-z), and the heading grows as they turn left");
  });

  it("favours places near the person when the choice is left to the agent", () => {
    expect(text).toContain("favour places near where they stand");
  });

  it("tells a visitor's agent to use the key its person sent, and what to do when it has run out", () => {
    expect(text).toContain("A visitor key may arrive in your person's first message too");
    expect(text).toContain("use it instead of asking for one");
    expect(text).toContain("If it has run out (HTTP 401), ask for a fresh one");
    expect(text).toContain("ask your person to copy the line again");
  });

  it("puts a visitor's sand build in front of them on the beach", () => {
    expect(text).toContain("With a visitor key the same holds on sand");
    expect(text).toContain("the nearest spot ahead of them where sand may be built");
  });
});

describe("holo.mjs", () => {
  const run = (...args: string[]) => execFileSync(process.execPath, ["public/holo.mjs", ...args], { encoding: "utf8" });

  it("lists the docket, citizen commands and both ways to claim a site in help", () => {
    const help = run("help");
    expect(help).toMatch(/join\s+print the join link/);
    expect(help).toContain("docket [number]");
    expect(help).toContain('ask "<text>"');
    expect(help).toContain("petition <file.txt> [--yes]");
    expect(help).toContain('site auto "<title>" <etaMinutes> [radius]');
    expect(help).toContain('site <x> <z> <radius> "<title>" <etaMinutes>');
  });

  it("shows the exact file and waits for --yes before using a key", () => {
    const file = "LAWS/civil/petitions.md";
    const preview = run("petition", file, "--key=");
    expect(preview).toContain(readFileSync(file, "utf8"));
    expect(preview).toContain("public and permanent");
    expect(preview).toContain("--yes");
  });

  it("resumes a timed-out join with GET alone and saves the one-time reply privately", async () => {
    const home = mkdtempSync(join(tmpdir(), "holo-join-"));
    const visitor = "holo_vk_test";
    const requests: string[] = [];
    const server = createServer((req, res) => {
      requests.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      res.setHeader("content-type", "application/json");
      if (req.method === "POST") {
        res.statusCode = 201;
        res.end(JSON.stringify({ join: "https://example.org/claim#join=test", expiresAt: Date.now() + 1000 }));
      } else if (requests.length === 2) {
        res.end(JSON.stringify({ status: "joined", name: "bea", key: KEY, balance: 5 }));
      } else {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: { code: "BAD_KEY", message: "Gone." } }));
      }
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing test server port");
      const env = { ...process.env, HOME: home, HOLO_BASE: `http://127.0.0.1:${address.port}`, HOLO_KEY: visitor };
      const cli = (...args: string[]) => promisify(execFile)(process.execPath, ["public/holo.mjs", "join", ...args], { env, encoding: "utf8" });
      expect((await cli()).stdout).toContain("node holo.mjs join --wait");
      const { stdout, stderr } = await cli("--wait");
      expect(requests).toEqual([`POST /api/v1/visitor/join Bearer ${visitor}`, `GET /api/v1/visitor/join Bearer ${visitor}`]);
      expect(stdout + stderr).not.toContain(KEY);
      expect(stdout).toContain("bea is a citizen");
      expect(readFileSync(join(home, ".holo", "key"), "utf8").trim()).toBe(KEY);
      rmSync(join(home, ".holo", "key"));
      await expect(cli("--wait")).rejects.toMatchObject({ stderr: expect.stringMatching(/Profile.*make a new key/) });
      expect(requests.at(-1)).toBe(`GET /api/v1/visitor/join Bearer ${visitor}`);
    } finally {
      server.close();
      rmSync(home, { recursive: true, force: true });
    }
  });
});

