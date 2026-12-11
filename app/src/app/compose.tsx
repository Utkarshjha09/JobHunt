import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, ScrollView, Switch, Text } from "react-native";
import { Button, ErrorText, Field, Row, s } from "../components/ui";
import { api, type CoverLetter } from "../lib/api";

type Draft = { to: string; subject: string; body: string; letterId: string | null; attachment: { id: string; filename: string } | null };

export default function Compose() {
  const { jobId, companyId } = useLocalSearchParams<{ jobId?: string; companyId?: string }>();
  const [letters, setLetters] = useState<CoverLetter[]>([]);
  const [letterId, setLetterId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [attach, setAttach] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api<CoverLetter[]>("/cover-letters").then(setLetters).catch(() => {});
  }, []);

  useEffect(() => {
    const q = new URLSearchParams();
    if (jobId) q.set("jobId", jobId);
    if (companyId) q.set("companyId", companyId);
    if (letterId) q.set("letterId", letterId);
    api<Draft>(`/compose?${q}`)
      .then((d) => setDraft((prev) => ({ ...d, to: prev?.to || d.to })))
      .catch((e) => setError((e as Error).message));
  }, [jobId, companyId, letterId]);

  async function send() {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      await api("/emails/send", { body: { to: draft.to.trim(), subject: draft.subject, body: draft.body, jobId, companyId, attachResume: attach } });
      Alert.alert("Sent", `Your email to ${draft.to} is on its way.`);
      router.back();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!draft) return <ScrollView style={s.screen} contentContainerStyle={s.pad}><ErrorText error={error} /></ScrollView>;

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {letters.length > 1 && (
        <Row style={{ flexWrap: "wrap", marginBottom: 12 }}>
          {letters.map((l) => (
            <Button key={l.id} small kind={(letterId ?? draft.letterId) === l.id ? "primary" : "secondary"}
              title={l.name + (l.isDefault ? " ★" : "")} onPress={() => setLetterId(l.id)} />
          ))}
        </Row>
      )}
      <Field label="To (HR email)" value={draft.to} onChangeText={(to) => setDraft({ ...draft, to })} autoCapitalize="none" keyboardType="email-address" />
      <Field label="Subject" value={draft.subject} onChangeText={(subject) => setDraft({ ...draft, subject })} />
      <Field label="Message" value={draft.body} onChangeText={(body) => setDraft({ ...draft, body })} multiline style={{ minHeight: 260 }} />
      {draft.attachment ? (
        <Row style={{ justifyContent: "space-between", marginBottom: 14 }}>
          <Text style={[s.body, { flex: 1 }]}>Attach {draft.attachment.filename}</Text>
          <Switch value={attach} onValueChange={setAttach} />
        </Row>
      ) : (
        <Text style={[s.faint, { marginBottom: 14 }]}>No tailored resume yet. Open the role and tap Tailor resume to attach one.</Text>
      )}
      <ErrorText error={error} />
      <Button title="Send from my Gmail" onPress={send} busy={busy} disabled={!/^\S+@\S+\.\S+$/.test(draft.to.trim())} />
    </ScrollView>
  );
}
