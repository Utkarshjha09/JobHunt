import { Stack, router, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Badge, Button, Card, ErrorText, F, Monogram, Notice, Row, Section, T, platformTheme, s } from "../../components/ui";
import { api, waitForTask, type Email, type Job } from "../../lib/api";
import { when } from "../../lib/format";
import { useApi } from "../../lib/useApi";

type Detail = Job & {
  description: string;
  company: { id: string; name: string; hrEmail: string | null };
  documents: { id: string; kind: string; filename: string; createdAt: string }[];
  emails: Email[];
};

const PLATFORMS = ["LinkedIn", "Naukri", "Company website", "Indeed", "Glassdoor", "Unstop", "Wellfound", "Email to HR", "Other"];

export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: j, error, refreshing, refresh, reload } = useApi<Detail>(`/jobs/${id}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [showJd, setShowJd] = useState(false);

  if (!j) return <ScrollView style={s.screen} contentContainerStyle={s.pad}><ErrorText error={error} /></ScrollView>;

  async function runTask(kind: "tailor" | "apply") {
    setBusy(kind);
    setTaskError(null);
    try {
      const t = await api<{ id: string }>(`/jobs/${j!.id}/${kind}`, { method: "POST", body: {} });
      const res = await waitForTask<{ result?: string }>(t.id);
      if (kind === "apply") {
        Alert.alert(res.result === "applied" ? "Applied" : "Needs you",
          res.result === "applied" ? "The application was submitted." : "The agent filled what it could. See the note on this role.");
      }
      reload();
    } catch (e) {
      setTaskError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function markApplied() {
    Alert.alert("Where did you apply?", undefined, [
      ...PLATFORMS.map((via) => ({
        text: via,
        onPress: async () => { await api(`/jobs/${j!.id}/mark-applied`, { body: { via } }); reload(); },
      })),
      { text: "Cancel", style: "cancel" as const },
    ]);
  }

  const doc = (kind: string) => j.documents.find((d) => d.kind === kind);
  async function openDoc(docId: string) {
    const { url } = await api<{ url: string }>(`/documents/${docId}/link`); // 5-minute link
    await WebBrowser.openBrowserAsync(url);
  }

  const theme = platformTheme(j.appliedVia ?? j.source);

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <Stack.Screen options={{ title: "" }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Monogram name={j.company.name} theme={theme} size={48} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: F.displayBold, fontSize: 20, lineHeight: 24, color: T.ink }}>{j.title}</Text>
          <Text style={[s.sub, { fontSize: 13.5 }]}>{j.company.name} · {j.location || "Location not listed"}</Text>
        </View>
      </View>
      <Row style={{ marginTop: 14, flexWrap: "wrap" }}>
        <Badge label={j.status === "needs_review" ? "Needs you" : j.status} tone={j.status} />
        {j.score != null ? <Badge label={`${j.score}% match`} tone="applied" /> : null}
        {j.appliedVia ? <Badge label={j.appliedVia} theme={theme} /> : null}
      </Row>
      {j.appliedAt ? (
        <View style={{ marginTop: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: T.tealSoft, borderRadius: 16, paddingVertical: 12 }}>
          <Ionicons name="checkmark" size={14} color={T.teal} />
          <Text style={{ fontFamily: F.displayBold, fontSize: 13.5, color: T.teal }}>
            {j.appliedBy === "agent" ? "Agent applied" : "You applied"} {when(j.appliedAt)}
          </Text>
        </View>
      ) : null}
      {j.reviewNote ? (
        <View style={{ marginTop: 14 }}>
          <Notice color={T.marigold}><Text style={[s.body, { fontSize: 13.5 }]}>{j.reviewNote}</Text></Notice>
        </View>
      ) : null}

      {j.reasons?.length ? (
        <Section title="Why it fits">
          <Card>
            {j.reasons.map((r) => (
              <Row key={r} style={{ alignItems: "flex-start", marginBottom: 6 }}>
                <Ionicons name="checkmark-circle" size={15} color={T.teal} style={{ marginTop: 3 }} />
                <Text style={[s.body, { flex: 1, fontSize: 14 }]}>{r}</Text>
              </Row>
            ))}
            {j.missing?.length ? <Text style={[s.sub, { marginTop: 6 }]}>Gaps: {j.missing.join(", ")}</Text> : null}
          </Card>
        </Section>
      ) : null}

      <View style={{ marginTop: 22, gap: 10 }}>
        {!j.appliedAt && <Button title="Let the agent apply" icon="paper-plane-outline" onPress={() => runTask("apply")} busy={busy === "apply"} />}
        <Button title="Email HR with cover letter" kind={j.appliedAt ? "primary" : "secondary"} icon="mail-outline"
          onPress={() => router.push({ pathname: "/compose", params: { jobId: j.id } })} />
        <Row>
          <View style={{ flex: 1 }}>
            <Button small kind="secondary" title={doc("resume_tex") ? "Re-tailor resume" : "Tailor resume"} onPress={() => runTask("tailor")} busy={busy === "tailor"} />
          </View>
          <View style={{ flex: 1 }}>
            <Button small kind="secondary" title="Open job page" onPress={() => WebBrowser.openBrowserAsync(j.applyUrl || j.url)} />
          </View>
        </Row>
        {!j.appliedAt && (
          <Row>
            <View style={{ flex: 1 }}><Button small kind="secondary" title="I applied myself" onPress={markApplied} /></View>
            {j.status !== "other" && (
              <View style={{ flex: 1 }}>
                <Button small kind="danger" title="Not interested" onPress={async () => { await api(`/jobs/${j.id}/skip`, { body: {} }); router.back(); }} />
              </View>
            )}
          </Row>
        )}
        <ErrorText error={taskError} />
      </View>

      {j.documents.length ? (
        <Section title="Tailored for this role">
          {j.documents.map((d) => (
            <Card key={d.id} onPress={() => openDoc(d.id)}>
              <Row>
                <Ionicons name={d.kind.includes("pdf") ? "document-text-outline" : "code-slash-outline"} size={18} color={T.indigo} />
                <View style={{ flex: 1 }}>
                  <Text style={s.title} numberOfLines={1}>{d.filename}</Text>
                  <Text style={s.faint}>{d.kind.replace(/_/g, " ")} · tap to open</Text>
                </View>
              </Row>
            </Card>
          ))}
        </Section>
      ) : null}

      {j.description ? (
        <Section title="Job description">
          <Card>
            <Text style={[s.body, { fontSize: 14 }]} numberOfLines={showJd ? undefined : 8}>{j.description}</Text>
            <Text style={{ color: T.cobalt, fontFamily: F.bold, fontSize: 13, marginTop: 8 }} onPress={() => setShowJd(!showJd)}>{showJd ? "Show less" : "Show all"}</Text>
          </Card>
        </Section>
      ) : null}
    </ScrollView>
  );
}
