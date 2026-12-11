import { router } from "expo-router";
import { Text, View } from "react-native";
import type { Email, Job } from "../lib/api";
import { time, when } from "../lib/format";
import { Badge, F, Monogram, Press, T, platformTheme, s, shadow, type Theme } from "./ui";

const STATUS_LABEL: Record<string, string> = {
  needs_review: "Needs you", matched: "Match", found: "Found", other: "Other",
};

/** Job card from the design: monogram, role, company, platform tag; status or score underneath. */
export function JobRow({ job, showCompany = true }: { job: Job; showCompany?: boolean }) {
  const theme = platformTheme(job.appliedVia ?? job.source);
  const platform = job.appliedVia ?? (job.source && job.source !== "manual" ? job.source : null);
  return (
    <Press onPress={() => router.push(`/job/${job.id}`)} accessibilityLabel={`${job.title} at ${job.company.name}`} style={[s.card, shadow.soft]}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <Monogram name={job.company.name} theme={theme} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.title} numberOfLines={2}>{job.title}</Text>
          <Text style={[s.sub, { marginTop: 1 }]} numberOfLines={1}>
            {showCompany ? `${job.company.name} · ` : ""}{job.location || "Location not listed"}
          </Text>
        </View>
        {platform ? <Badge label={platform} theme={theme} /> : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12, gap: 8 }}>
        <Text style={{ flex: 1, fontFamily: F.medium, fontSize: 12.5, color: T.slate }} numberOfLines={1}>
          {job.appliedAt
            ? `${job.appliedBy === "agent" ? "The agent applied" : "You applied"} ${when(job.appliedAt)}`
            : job.score != null
              ? <Text style={{ fontFamily: F.displayBold, color: T.teal }}>{job.score}% match</Text>
              : "Not matched yet"}
        </Text>
        <Badge label={STATUS_LABEL[job.status] ?? job.status} tone={job.status} />
      </View>
      {job.reviewNote && job.status === "needs_review" ? (
        <Text style={[s.faint, { marginTop: 8, color: T.marigold }]} numberOfLines={2}>{job.reviewNote}</Text>
      ) : null}
    </Press>
  );
}

// ---------- activity timeline ----------
export type FeedItem = {
  id: string;
  at: string;
  title: string;
  sub: string;
  platform: string | null;
  label: string;
  tone: string;
  person?: string;
  onPress?: () => void;
};

const MAIL: Record<string, [string, string]> = {
  application_confirmation: ["Confirmed", "applied"],
  interview: ["Interview", "interview"],
  assessment: ["Test", "assessment"],
  quiz: ["Quiz", "quiz"],
  class: ["Class", "replied"],
  rejection: ["Rejected", "rejected"],
  offer: ["Offer", "offer"],
  needs_reply: ["Reply needed", "needs_review"],
  hr_outreach: ["HR reached out", "replied"],
};

export function mailLabel(m: Email): [string, string] {
  if (m.direction === "out") return ["Sent", "sent"];
  return MAIL[m.kind] ?? ["Mail", "low"];
}

export function jobToFeed(j: Job): FeedItem {
  return {
    id: `j-${j.id}`, at: j.appliedAt ?? "", title: j.company.name, sub: j.title,
    platform: j.appliedVia, label: "Applied", tone: "applied",
    person: j.appliedBy === "agent" ? "Applied by the agent" : "Applied by you",
    onPress: () => router.push(`/job/${j.id}`),
  };
}

export function mailToFeed(m: Email): FeedItem {
  const [label, tone] = mailLabel(m);
  return {
    id: `m-${m.id}`, at: m.sentAt,
    title: m.company?.name ?? m.platform ?? (m.direction === "out" ? m.toAddr : m.fromAddr),
    sub: m.summary || m.subject, platform: m.platform, label, tone,
    person: m.direction === "out" ? "You wrote" : "HR wrote",
    onPress: m.company ? () => router.push(`/company/${m.company!.id}`) : undefined,
  };
}

/** One row of the timeline: a coloured node on a spine, then a white card. */
export function TimelineItem({ item, last }: { item: FeedItem; last: boolean }) {
  const theme: Theme = platformTheme(item.platform);
  return (
    <View style={{ flexDirection: "row", gap: 10 }}>
      <View style={{ width: 16, alignItems: "center" }}>
        <View style={{ marginTop: 16, width: 10, height: 10, borderRadius: 5, backgroundColor: theme.accent }} />
        {!last ? <View style={{ marginTop: 4, width: 2, flex: 1, backgroundColor: T.divider, borderRadius: 1 }} /> : null}
      </View>
      <View style={{ flex: 1 }}>
      <Press onPress={item.onPress} accessibilityLabel={`${item.label}: ${item.title}`}
        style={[{ backgroundColor: T.pure, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 10 }, shadow.hair]}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontFamily: F.displayBold, fontSize: 14.5, color: T.ink }} numberOfLines={1}>{item.title}</Text>
            <Text style={{ fontFamily: F.body, fontSize: 12.5, color: T.slate }} numberOfLines={1}>{item.sub}</Text>
          </View>
          <Badge label={item.label} tone={item.tone} />
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 6, gap: 8 }}>
          <Text style={{ flex: 1, fontFamily: F.medium, fontSize: 11.5, color: T.muted }} numberOfLines={1}>
            {item.person}
            {item.platform ? <Text style={{ fontFamily: F.bold, color: theme.text }}>{` · ${item.platform}`}</Text> : null}
          </Text>
          <Text style={{ fontFamily: F.semibold, fontSize: 11.5, color: T.muted, fontVariant: ["tabular-nums"] }}>{item.at ? time(item.at) : ""}</Text>
        </View>
      </Press>
      </View>
    </View>
  );
}
