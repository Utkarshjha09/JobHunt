import { Stack, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, ScrollView, Switch, Text } from "react-native";
import { Button, Card, ErrorText, Field, Row, s } from "../../components/ui";
import { api, waitForTask, type CoverLetter } from "../../lib/api";

const BLANK: Omit<CoverLetter, "id"> = {
  name: "", audience: "hr", subject: "Application for {{role}} at {{company}}", body: "", isDefault: false,
};

export default function EditLetter() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const [l, setL] = useState<Omit<CoverLetter, "id">>(BLANK);
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isNew) api<CoverLetter[]>("/cover-letters").then((all) => { const f = all.find((x) => x.id === id); if (f) setL(f); });
  }, [id, isNew]);

  async function save() {
    setBusy("save");
    setError(null);
    try {
      const body = { name: l.name, audience: l.audience, subject: l.subject, body: l.body, isDefault: l.isDefault };
      if (isNew) await api("/cover-letters", { body });
      else await api(`/cover-letters/${id}`, { method: "PUT", body });
      router.back();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function generate() {
    setBusy("ai");
    setError(null);
    try {
      const t = await api<{ id: string }>("/cover-letters/generate", { body: { audience: l.audience, instructions } });
      const r = await waitForTask<{ subject: string; body: string }>(t.id);
      setL({ ...l, subject: r.subject || l.subject, body: r.body, name: l.name || "AI draft" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function remove() {
    Alert.alert("Delete this cover letter?", undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: async () => { await api(`/cover-letters/${id}`, { method: "DELETE" }); router.back(); } },
    ]);
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: isNew ? "New cover letter" : l.name || "Cover letter" }} />
      <Field label="Name" value={l.name} onChangeText={(name) => setL({ ...l, name })} placeholder="e.g. Analyst roles — to HR" />
      <Row style={{ marginBottom: 14 }}>
        <Button small kind={l.audience === "hr" ? "primary" : "secondary"} title="Email to HR" onPress={() => setL({ ...l, audience: "hr" })} />
        <Button small kind={l.audience === "company" ? "primary" : "secondary"} title="Company application" onPress={() => setL({ ...l, audience: "company" })} />
      </Row>
      <Field label="Subject" value={l.subject} onChangeText={(subject) => setL({ ...l, subject })} />
      <Field label="Letter" value={l.body} onChangeText={(body) => setL({ ...l, body })} multiline style={{ minHeight: 280 }} />
      <Row style={{ justifyContent: "space-between", marginBottom: 16 }}>
        <Text style={[s.body, { flex: 1 }]}>Use as my default {l.audience === "hr" ? "HR email" : "company letter"}</Text>
        <Switch value={l.isDefault} onValueChange={(isDefault) => setL({ ...l, isDefault })} />
      </Row>

      <Card>
        <Text style={s.title}>Write it with AI</Text>
        <Text style={[s.sub, { marginBottom: 10 }]}>Drafts a reusable template from your resume. Check every claim before saving.</Text>
        <Field label="Anything to stress? (optional)" value={instructions} onChangeText={setInstructions} placeholder="e.g. focus on SQL and dashboards, keep it short" />
        <Button title="Generate draft" kind="secondary" onPress={generate} busy={busy === "ai"} />
      </Card>

      <ErrorText error={error} />
      <Button title="Save" onPress={save} busy={busy === "save"} disabled={!l.name.trim() || !l.body.trim()} />
      {!isNew && <Text style={{ height: 10 }} />}
      {!isNew && <Button title="Delete" kind="danger" onPress={remove} />}
    </ScrollView>
  );
}
