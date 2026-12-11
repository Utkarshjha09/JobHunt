import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { JobRow, TimelineItem, jobToFeed, mailToFeed } from "../../components/JobRow";
import {
  CountUp, Deck, Dot, Empty, ErrorText, F, LinkText, Notice, PlatformBar, Press, Section, Segmented, T, TabFrame,
  kindTheme, s, useLayout,
} from "../../components/ui";
import { api, type Dashboard } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { findClashes, nextFreeSlot } from "../../lib/clashes";
import { ago, dayLabel, time, until } from "../../lib/format";
import { useApi } from "../../lib/useApi";

const RANGES = [
  { id: "24h", label: "Last 24 h" },
  { id: "today", label: "Today" },
  { id: "7d", label: "7 days" },
] as const;

type Tab = "all" | "activity" | "jobs";

function greeting(name?: string) {
  const h = new Date().getHours();
  const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const first = name?.split(" ")[0];
  return first ? `${part}, ${first}` : part;
}

export default function Today() {
  const { user } = useAuth();
  const { compact } = useLayout();
  const [range, setRange] = useState<string>("24h");
  const [tab, setTab] = useState<Tab>("all");
  const [running, setRunning] = useState(false);
  const { data, error, refreshing, refresh, reload } = useApi<Dashboard>(`/dashboard?range=${range}`);

  const feed = useMemo(() => {
    if (!data) return [];
    return [...data.applied.filter((j) => j.appliedAt).map(jobToFeed), ...data.recentEmails.map(mailToFeed)]
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [data]);
  const clashes = useMemo(() => findClashes(data?.events ?? []), [data]);
  const jobs = useMemo(() => [...(data?.needsReview ?? []), ...(data?.applied ?? [])], [data]);

  async function runNow() {
    setRunning(true);
    try {
      await api("/agent/run", { method: "POST", body: {} });
      setTimeout(reload, 4000);
    } catch (e) {
      Alert.alert("The agent didn't start", (e as Error).message);
    } finally {
      setRunning(false);
    }
  }

  function resolveClash() {
    const c = clashes[0];
    const slot = nextFreeSlot(c.move, data?.events ?? []);
    const name = c.move.company?.name ?? c.move.title;
    if (!slot) return router.navigate("/schedule");
    Alert.alert(
      `Move ${name} to ${time(slot.toISOString())}?`,
      `${c.keep.company?.name ?? c.keep.title} matters more, so it stays where it is.` +
        (c.move.kind === "interview" ? " This changes your schedule only. Email the recruiter to change the real time." : ""),
      [
        { text: "Keep both", style: "cancel" },
        {
          text: `Move ${name}`,
          onPress: async () => {
            const length = new Date(c.move.endsAt ?? c.move.startsAt).getTime() - new Date(c.move.startsAt).getTime();
            await api(`/events/${c.move.id}`, {
              method: "PATCH",
              body: { startsAt: slot.toISOString(), endsAt: c.move.endsAt ? new Date(slot.getTime() + length).toISOString() : undefined },
            });
            reload();
          },
        },
      ],
    );
  }

  const c = data?.counts;
  const big = compact ? 34 : 40;
  const visibleFeed = tab === "all" ? feed.slice(0, 4) : feed;
  const visibleJobs = tab === "all" ? jobs.slice(0, 3) : jobs;

  return (
    <TabFrame>
      <ScrollView contentContainerStyle={s.tabPad} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={T.indigo} colors={[T.cobalt]} />}>
        <Deck>
          <Text style={{ fontFamily: F.display, fontSize: 15, color: T.onIndigo }}>{greeting(user?.name)}</Text>

          <View style={{ flexDirection: "row", gap: 18, marginTop: 14 }}>
            <View style={{ flex: 1 }}>
              <CountUp value={c?.applied ?? 0} style={{ fontFamily: F.displayBold, fontSize: big, color: "#fff", letterSpacing: -1.2, lineHeight: big + 4 }} />
              <Text style={{ fontFamily: F.medium, fontSize: 13, color: T.onIndigo }}>
                {c?.applied === 1 ? "application" : "applications"}{c?.appliedByAgent ? `, ${c.appliedByAgent} by the agent` : ""}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <CountUp value={c?.hrReplies ?? 0} style={{ fontFamily: F.displayBold, fontSize: big, color: T.mint, letterSpacing: -1.2, lineHeight: big + 4 }} />
              <Text style={{ fontFamily: F.medium, fontSize: 13, color: T.onIndigo }}>{c?.hrReplies === 1 ? "reply from HR" : "replies from HR"}</Text>
            </View>
          </View>

          <View style={{ marginTop: 20 }}>
            {data?.byPlatform.length ? (
              <>
                <Text style={{ fontFamily: F.semibold, fontSize: 12.5, color: T.onIndigoFaint, marginBottom: 8 }}>Where it applied</Text>
                <PlatformBar items={data.byPlatform} />
              </>
            ) : (
              <Text style={{ fontFamily: F.body, fontSize: 13.5, color: T.onIndigo, lineHeight: 19 }}>
                {data ? "No applications in this period yet. Add companies, or run the agent now." : " "}
              </Text>
            )}
          </View>

          <View style={{ height: 1, backgroundColor: "rgba(255,255,255,0.1)", marginVertical: 16 }} />

          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Dot color={data?.lastRun ? T.tealBright : T.onIndigoFaint} size={7} />
              <Text numberOfLines={1} style={{ flex: 1, fontFamily: F.medium, fontSize: 12.5, color: T.onIndigo }}>
                {data?.lastRun ? `Last run ${ago(data.lastRun.at)}` : "The agent hasn't run yet"}
              </Text>
            </View>
            <Press onPress={runNow} disabled={running} accessibilityLabel="Run the agent now"
              style={{ backgroundColor: T.tealBright, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, opacity: running ? 0.6 : 1 }}>
              <Text style={{ fontFamily: F.bold, fontSize: 12.5, color: T.indigo }}>{running ? "Starting…" : "Run now"}</Text>
            </Press>
          </View>
        </Deck>

        {/* Period */}
        <View style={{ flexDirection: "row", gap: 6, marginTop: 14 }}>
          {RANGES.map((r) => (
            <Pressable key={r.id} onPress={() => setRange(r.id)} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: range === r.id }}
              style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: range === r.id ? T.mist : "transparent" }}>
              <Text style={{ fontFamily: range === r.id ? F.bold : F.medium, fontSize: 13, color: range === r.id ? T.ink : T.muted }}>{r.label}</Text>
            </Pressable>
          ))}
        </View>

        <ErrorText error={error} />

        {(clashes[0] || c?.needsReview) ? (
          <View style={{ marginTop: 12 }}>
            {clashes[0] ? (
              <Notice color={T.coral} action="Fix" onAction={resolveClash} onPress={() => router.navigate("/schedule")}>
                <Text numberOfLines={2} style={{ fontFamily: F.body, fontSize: 13.5, color: T.ink }}>
                  <Text style={{ fontFamily: F.semibold }}>{clashes[0].keep.company?.name ?? clashes[0].keep.title}</Text> and{" "}
                  <Text style={{ fontFamily: F.semibold }}>{clashes[0].move.company?.name ?? clashes[0].move.title}</Text> overlap at{" "}
                  {time(new Date(clashes[0].overlapStart).toISOString())}
                </Text>
              </Notice>
            ) : null}
            {c?.needsReview ? (
              <Notice color={T.marigold} action="Review" onAction={() => setTab("jobs")}>
                <Text style={{ fontFamily: F.body, fontSize: 13.5, color: T.ink }}>
                  <Text style={{ fontFamily: F.semibold }}>{c.needsReview} {c.needsReview === 1 ? "application needs" : "applications need"} you</Text> to finish
                </Text>
              </Notice>
            ) : null}
          </View>
        ) : null}

        <View style={{ marginTop: 16 }}>
          <Segmented<Tab> value={tab} onChange={setTab} options={[
            { id: "all", label: "Overview" },
            { id: "activity", label: `Activity ${feed.length || ""}`.trim() },
            { id: "jobs", label: `Jobs ${jobs.length || ""}`.trim() },
          ]} />
        </View>

        {tab === "all" && (
          <Section title="Coming up" right={<LinkText title="Schedule" onPress={() => router.navigate("/schedule")} />}>
            {data?.events.length ? (
              <View style={[{ backgroundColor: T.pure, borderRadius: 16, overflow: "hidden" }]}>
                {data.events.slice(0, 3).map((e, i) => {
                  const th = kindTheme(e.kind);
                  return (
                    <Press key={e.id} onPress={() => router.navigate("/schedule")}
                      style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 13, borderTopWidth: i ? 1 : 0, borderTopColor: T.divider, backgroundColor: T.pure }}>
                      <View style={{ width: 52 }}>
                        <Text style={{ fontFamily: F.displayBold, fontSize: 13.5, color: T.ink }}>{time(e.startsAt)}</Text>
                        <Text style={{ fontFamily: F.medium, fontSize: 11.5, color: T.muted }} numberOfLines={1}>{dayLabel(e.startsAt)}</Text>
                      </View>
                      <View style={{ width: 3, alignSelf: "stretch", borderRadius: 2, backgroundColor: th.soft }} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ fontFamily: F.displayBold, fontSize: 15, color: T.ink }} numberOfLines={1}>{e.company?.name ?? e.platform ?? e.title}</Text>
                        <Text style={{ fontFamily: F.medium, fontSize: 12.5, color: th.text }} numberOfLines={1}>
                          {e.kind.charAt(0).toUpperCase() + e.kind.slice(1)} · {until(e.startsAt)}{e.priority === "high" ? " · high priority" : ""}
                        </Text>
                      </View>
                    </Press>
                  );
                })}
              </View>
            ) : <Empty text="Nothing in the next 7 days." />}
          </Section>
        )}

        {(tab === "all" || tab === "activity") && (
          <Section title="Activity" right={tab === "all" && feed.length > 4 ? <LinkText title="See all" onPress={() => setTab("activity")} /> : undefined}>
            {visibleFeed.length ? visibleFeed.map((item, i) => <TimelineItem key={item.id} item={item} last={i === visibleFeed.length - 1} />)
              : <Empty text="No applications or HR mail in this period." />}
          </Section>
        )}

        {(tab === "all" || tab === "jobs") && (
          <Section title="Jobs" right={tab === "all" && jobs.length > 3 ? <LinkText title="See all" onPress={() => setTab("jobs")} /> : undefined}>
            {visibleJobs.length ? visibleJobs.map((j) => <JobRow key={j.id} job={j} />)
              : <Empty title="Nothing applied yet" text="Add companies you want to work at. The agent finds their open roles and applies to the ones that fit your resume."
                  action="Add a company" onAction={() => router.navigate("/companies")} />}
          </Section>
        )}
      </ScrollView>
    </TabFrame>
  );
}
