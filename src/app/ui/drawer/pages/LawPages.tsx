"use client";

import { MONO, REPOSITORY, shortDate } from "../../kit";
import type { DrawerPage } from "../Drawer";
import { CHARTER, findLaw, frontMatterOf, frontMatterRows, historyOf, lawBlocks, laws, repoPath } from "../laws";
import LawText from "../LawText";
import { C, Empty, PageHead, Section, body, link, small, table, td, th } from "../parts";

/** The code of laws' front page: the charter and every law, each with its first sentence. */
export function LawsPage({ onNavigate }: { onNavigate(page: DrawerPage): void }) {
  const list = laws();
  return (
    <>
      <PageHead kicker="Holo" title="Holo code of laws" />
      <p style={body}>
        The charter sits above the laws. Natural law is the world&apos;s physics, and civil law is what citizens have agreed. Every word is public, and each change links to
        its commit on GitHub.
      </p>
      <ul style={{ listStyle: "none", margin: "18px 0 0", padding: 0 }}>
        {list.map((law, i) => {
          const group = law.kind === "charter" ? "The charter" : law.kind === "natural" ? "Natural law" : "Civil law";
          const prev = list[i - 1];
          const newGroup = !prev || prev.kind !== law.kind;
          return (
            <li key={law.file}>
              {newGroup && law.kind !== "charter" ? <Section>{group}</Section> : null}
              <button
                type="button"
                className="drawer-lawrow"
                onClick={() => onNavigate({ kind: "law", file: law.file })}
                style={{
                  display: "block",
                  width: "calc(100% + 20px)",
                  margin: "0 -10px",
                  padding: "10px 10px 11px",
                  border: 0,
                  borderTop: newGroup ? 0 : `1px solid ${C.rule}`,
                  borderRadius: newGroup ? 10 : 0,
                  color: C.ink,
                  textAlign: "left",
                  cursor: "pointer",
                  font: "inherit",
                }}
              >
                <span style={{ display: "block", fontWeight: 700, fontSize: 15, lineHeight: 1.35 }}>{law.title}</span>
                {law.summary ? <span style={{ display: "block", marginTop: 3, color: C.muted, fontSize: 14, lineHeight: 1.5 }}>{law.summary}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** One law: its words, its numbers and its history. */
export function LawPage({ file }: { file: string }) {
  const law = findLaw(file);
  if (!law) {
    return (
      <>
        <PageHead kicker="Holo code of laws" title="Not found" />
        <Empty>There is no law at {file}.</Empty>
      </>
    );
  }
  const path = repoPath(law.file);
  const rows = law.file === CHARTER ? [] : frontMatterRows(frontMatterOf(law.file));
  const history = historyOf(law.file);
  const kicker = law.kind === "charter" ? "The charter" : `Holo code of laws · ${law.kind}`;

  return (
    <>
      <PageHead
        kicker={kicker}
        title={law.heading}
        aside={
          <a href={`${REPOSITORY}/blob/main/${path}`} target="_blank" rel="noreferrer" style={{ ...link, fontSize: 13, whiteSpace: "nowrap" }}>
            View on GitHub
          </a>
        }
      />
      {law.kind === "charter" ? <p style={{ ...small, margin: "-6px 0 18px" }}>Only the sovereign can change the charter.</p> : null}

      <LawText tree={lawBlocks(law)} base={path} />

      {rows.length > 0 ? (
        <>
          <Section>The numbers</Section>
          <table style={table}>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row" style={{ ...td, fontWeight: 400, color: C.muted, width: "48%", paddingRight: 14 }}>
                    {r.label}
                  </th>
                  <td style={{ ...td, whiteSpace: "pre-line", overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}>{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      <Section>History</Section>
      {history.length === 0 ? (
        <Empty>No recorded changes yet.</Empty>
      ) : (
        <table style={table}>
          <thead>
            <tr>
              <th style={th}>Date</th>
              <th style={th}>Change</th>
              <th style={{ ...th, paddingRight: 0 }}>Commit</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.hash}>
                <td style={{ ...td, color: C.muted, whiteSpace: "nowrap", paddingRight: 14 }}>{shortDate(h.date)}</td>
                <td style={td}>{h.subject}</td>
                <td style={{ ...td, paddingRight: 0 }}>
                  <a href={`${REPOSITORY}/commit/${h.hash}`} target="_blank" rel="noreferrer" style={{ ...link, fontFamily: MONO, fontSize: 13 }}>
                    {h.hash.slice(0, 7)}
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p style={{ ...small, marginTop: 10 }}>Links open commits in github.com/andyszy/holo.</p>
      <p style={{ ...small, marginTop: 18, color: C.ink }}>Changing a law takes an act. Petitions open later.</p>
    </>
  );
}
