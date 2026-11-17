import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it } from "vitest";
import ReferralsView from "./referrals-view";
import ReferralPanel from "../scouter/referral-panel";

const round = { id: "2026-11", name: "November 2026", startDate: "2026-11-18", endDate: "2026-11-25" };

it("renders editable monthly dates with the real month's last day", () => {
  const client = new QueryClient();
  client.setQueryData(["admin", "referrals", ""], { enabled: true, window: round, rounds: [round], referrals: [], scouters: [] });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><ReferralsView /></QueryClientProvider>);
  expect(html).toContain('value="2026-11-18"');
  expect(html).toContain('value="2026-11-25"');
  expect(html).toContain('max="2026-11-30"');
  expect(html).toContain("Create a monthly bonus round");
  expect(html).not.toContain("October 15");
  expect(html).not.toContain("Wave 10");
  client.clear();
});

it("shows scouters the configured signup dates and current bonus month", () => {
  const client = new QueryClient();
  client.setQueryData(["scouter", "referrals"], { enabled: true, window: round, code: "code", path: "/r/code", referrals: [], count: 0, qualifiedCount: 0, eligible: false });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><ReferralPanel /></QueryClientProvider>);
  expect(html).toContain("18 Nov 2026");
  expect(html).toContain("25 Nov 2026");
  expect(html).toContain("November 2026");
  expect(html).not.toContain("October 15");
  expect(html).not.toContain("Wave 10");
  client.clear();
});
