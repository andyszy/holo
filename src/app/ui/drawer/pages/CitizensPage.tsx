"use client";

/** Every citizen, oldest first, with who invited them. Public, as the record is. */
import { useEffect, useState } from "react";

import { type Citizen, watchCitizens } from "@/net";
import { shortDate } from "../../kit";
import { C, Empty, PageHead, table, td, th } from "../parts";

export default function CitizensPage() {
  // Undefined until the server answers; null with no server.
  const [citizens, setCitizens] = useState<Citizen[] | null | undefined>(undefined);
  useEffect(() => watchCitizens(setCitizens), []);

  return (
    <>
      <PageHead kicker={citizens ? `Public · ${citizens.length.toLocaleString("en-US")}` : "Public"} title="Citizens" />
      {citizens === undefined ? null : citizens === null ? (
        <Empty>The list of citizens could not be read.</Empty>
      ) : (
        <table style={table}>
          <thead>
            <tr>
              <th style={th}>Name</th>
              <th style={th}>Since</th>
            </tr>
          </thead>
          <tbody>
            {citizens.map((c) => (
              <tr key={c.name}>
                <td style={td}>
                  <span style={{ fontWeight: 600 }}>{c.name}</span>
                  {c.role === "sovereign" ? <span style={{ color: C.muted }}> · the sovereign</span> : null}
                  {c.invitedBy ? <div style={{ color: C.muted, fontSize: 13 }}>invited by {c.invitedBy}</div> : null}
                </td>
                <td style={{ ...td, color: C.muted, whiteSpace: "nowrap" }}>{shortDate(c.foundedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
