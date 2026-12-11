import { Stack, router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { JobRow, mailLabel } from "../../components/JobRow";
import { Badge, Button, Card, Empty, ErrorText, F, Monogram, Row, Section, Segmented, Switch, T, kindTheme, platformTheme, s } from "../../components/ui";
import { api, type Activity, type Email, type EventItem, type Job } from "../../lib/api";
import { ago, when } from "../../lib/format";
import { useApi } from "../../lib/useApi";

type Detail = {
  id: string; name: string; stage: string; watching: boolean; boardFound: string | null; hrEmail: string | null; careersUrl: string | null;
  jobs: Job[]; events: EventItem[]; emails: Email[]; activities: Activity[];
};

const STEPS = ["applied", "assessment", "interview", "offer"];

export default function CompanyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: c, error, refreshing, refresh, reload } = useApi<Detail>(`/companies/${id}`);
  const [tab, setTab] = useState<"process" | "roles" | "mail">("process");

  if (!c) return <ScrollView style={s.screen} contentContainerStyle={s.pad}><ErrorText error={error} /></ScrollView>;

  const reached = STEPS.indexOf(c.stage);
  const matched = c.jobs.filter((j) => ["matched", "needs_review"].includes(j.status));
  const applied = c.jobs.filter((j) => j.appliedAt);
  const others = c.jobs.filter((j) => j.status === "other" || j.status === "found");

  async function toggleWatch(v: boolean) {
    await api(`/companies/${c!.id}`, { method: "PUT", body: { watching: v } });
    reload();
  }

  function remove() {
    Alert.alert(`Remove ${c!.name}?`, "This deletes its roles, linked mail and timeline from Shadow. Applications you already sent are not withdrawn.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: async () => { await api(`/companies/${c!.id}`, { method: "DELETE" }); router.back(); } },
    ]);
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <Stack.Screen options={{ title: "" }} />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Monogram name={c.name} size={48} theme={{ accent: T.indigo, soft: T.mist, text: T.indigo }} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: F.displayBold, fontSize: 22, color: T.ink, letterSpacing: -0.5 }}>{c.name}</Text>
          <Text style={s.sub}>{c.jobs.length} roles found{c.boardFound && c.boardFound !== "not found" ? ` · ${c.boardFound}` : ""}</Text>
        </View>
        <Badge label={c.stage} tone={c.stage} />
      </View>

      {/* Where you are with this company */}
      <Card style={{ marginTop: 18 }}>
        <Row style={{ gap: 6 }}>
          {STEPS.map((step, i) => (
            <View key={step} style={{ flex: 1 }}>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: c.stage === "rejected" ? T.coralSoft : i <= reached ? T.cobalt : T.mist }} />
              <Text style={{ marginTop: 6, fontFamily: i <= reached ? F.bold : F.medium, fontSize: 11.5, color: i <= reached ? T.ink : T.muted }}>
                {step.charAt(0).toUpperCase() + step.slice(1)}
              </Text>
            </View>
          ))}
        </Row>
        {c.stage === "rejected" ? <Text style={[s.sub, { color: T.coral, marginTop: 8 }]}>Not moving forward with this company.</Text> : null}
        <View style={{ height: 1, backgroundColor: T.divider, marginVertical: 14 }} />
        <Row style={{ justifyContent: "space-between" }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: F.semibold, fontSize: 14, color: T.ink }}>Search every hour</Text>
            <Text style={s.faint}>Apply to new roles that match</Text>
          </View>
          <Switch label="Search every hour" value={c.watching} onChange={toggleWatch} />
        </Row>
      </Card>

      <View style={{ marginTop: 4 }}>
        <Button title={c.hrEmail ? `Email HR · ${c.hrEmail}` : "Email HR"} icon="mail-outline" kind="secondary"
          onPress={() => router.push({ pathname: "/compose", params: { companyId: c.id } })} />
      </View>

      <View style={{ marginTop: 18 }}>
        <Segmented value={tab} onChange={setTab} options={[
          { id: "process", label: "Process" },
          { id: "roles", label: `Roles (${c.jobs.length})` },
          { id: "mail", label: `Mail (${c.emails.length})` },
        ]} />
      </View>

      {tab === "process" && (
        <>
          <Section title="Upcoming">
            {c.events.filter((e) => new Date(e.startsAt) > new Date()).map((e) => {
              const th = kindTheme(e.kind);
              return (
                <View key={e.id} style={{ backgroundColor: th.soft, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 10 }}>
                  <Row style={{ justifyContent: "space-between" }}>
                    <Text style={[s.title, { flex: 1 }]}>{e.title}</Text>
                    <Text style={{ fontFamily: F.bold, fontSize: 12, color: th.text }}>{e.kind.charAt(0).toUpperCase() + e.kind.slice(1)}</Text>
                  </Row>
                  <Text style={s.sub}>{when(e.startsAt)}</Text>
                  {e.prepPlan ? <Text style={[s.body, { marginTop: 8, fontSize: 13.5 }]}>{e.prepPlan}</Text> : null}
                </View>
              );
            })}
            {!c.events.some((e) => new Date(e.startsAt) > new Date()) && <Empty text="No upcoming steps." />}
          </Section>
          <Section title="Applications">
            {applied.length ? applied.map((j) => <JobRow key={j.id} job={j} showCompany={false} />) : <Empty text="Not applied yet." />}
          </Section>
          <Section title="Timeline">
            {c.activities.length ? c.activities.map((a, i) => (
              <View key={a.id} style={{ flexDirection: "row", gap: 10 }}>
                <View style={{ width: 14, alignItems: "center" }}>
                  <View style={{ marginTop: 6, width: 8, height: 8, borderRadius: 4, backgroundColor: platformTheme(a.platform).accent }} />
                  {i < c.activities.length - 1 ? <View style={{ width: 2, flex: 1, backgroundColor: T.divider, marginTop: 4 }} /> : null}
                </View>
                <View style={{ flex: 1, paddingBottom: 14 }}>
                  <Text style={[s.body, { fontSize: 14 }]}>{a.message}</Text>
                  <Text style={s.faint}>{ago(a.createdAt)}{a.platform ? ` · ${a.platform}` : ""}</Text>
                </View>
              </View>
            )) : <Empty text="Nothing yet." />}
          </Section>
        </>
      )}

      {tab === "roles" && (
        <>
          <Section title={`Match your profiles (${matched.length})`}>
            {matched.length ? matched.map((j) => <JobRow key={j.id} job={j} showCompany={false} />) : <Empty text="No open matches right now." />}
          </Section>
          <Section title={`Other open roles (${others.length})`}>
            <View style={{ backgroundColor: T.pure, borderRadius: 16, borderWidth: 1, borderColor: T.divider, overflow: "hidden" }}>
              {others.map((j, i) => (
                <Pressable key={j.id} onPress={() => router.push(`/job/${j.id}`)}
                  style={({ pressed }) => [{ paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: T.divider }, pressed && { backgroundColor: T.canvas }]}>
                  <Text style={{ fontFamily: F.semibold, fontSize: 14, color: T.ink }}>{j.title}</Text>
                  <Text style={s.faint}>{j.location || "Location not listed"}</Text>
                </Pressable>
              ))}
            </View>
            {!others.length ? <Empty text="None." /> : null}
          </Section>
        </>
      )}

      {tab === "mail" && (
        <Section title="Mail with this company">
          {c.emails.length ? c.emails.map((m) => {
            const [label, tone] = mailLabel(m);
            return (
              <Card key={m.id}>
                <Row style={{ justifyContent: "space-between" }}>
                  <Text style={[s.faint, { flex: 1 }]} numberOfLines={1}>{m.direction === "out" ? `You → ${m.toAddr}` : m.fromAddr}</Text>
                  <Badge label={label} tone={tone} />
                </Row>
                <Text style={[s.title, { marginTop: 6 }]}>{m.subject}</Text>
                <Text style={s.sub}>{m.summary || m.snippet}</Text>
                <Text style={[s.faint, { marginTop: 6 }]}>{when(m.sentAt)}{m.platform ? ` · ${m.platform}` : ""}</Text>
              </Card>
            );
          }) : <Empty text="No mail yet." />}
        </Section>
      )}

      <View style={{ marginTop: 28 }}>
        <Button title="Remove company" kind="danger" onPress={remove} />
      </View>
    </ScrollView>
  );
}
