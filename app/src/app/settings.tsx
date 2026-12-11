import { useEffect, useState } from "react";
import { Pressable, ScrollView, Switch, Text, View } from "react-native";
import { Badge, Button, C, Card, ErrorText, F, Field, Row, Section, s } from "../components/ui";
import { api } from "../lib/api";

type Settings = {
  llmProvider: string; llmModel: string; hasLlmKey: boolean; hasSerpApiKey: boolean; sharedAi?: boolean; sharedSearch?: boolean;
  candidate: Record<string, unknown>; preferences: { locations?: string[]; max_years_required?: number; min_match_score?: number };
  autoSubmit: boolean; autoEmailHr: boolean; dailyApplyLimit: number; agentEnabled: boolean;
};

const PROVIDERS = [
  { id: "openrouter", label: "OpenRouter", model: "anthropic/claude-sonnet-5.5" },
  { id: "anthropic", label: "Claude", model: "claude-opus-5-5" },
  { id: "openai", label: "ChatGPT", model: "" },
  { id: "gemini", label: "Gemini", model: "gemini-3.5-flash" },
];

const CANDIDATE_FIELDS: [string, string][] = [
  ["first_name", "First name"], ["last_name", "Last name"], ["phone", "Phone"], ["location", "City"],
  ["linkedin", "LinkedIn URL"], ["github", "GitHub URL"], ["portfolio", "Portfolio URL"], ["current_company", "Current company / college"],
  ["years_experience", "Years of experience"], ["notice_period", "Notice period"], ["expected_ctc", "Expected CTC"],
];

export default function SettingsScreen() {
  const [st, setSt] = useState<Settings | null>(null);
  const [me, setMe] = useState<{ timezone: string; digestHour: number } | null>(null);
  const [llmKey, setLlmKey] = useState("");
  const [serpKey, setSerpKey] = useState("");
  const [locations, setLocations] = useState("");
  const [ownKey, setOwnKey] = useState(false); // show the "use my own key" fields
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Settings>("/settings").then((x) => { setSt(x); setLocations((x.preferences.locations ?? []).join(", ")); }).catch((e) => setError(e.message));
    api<{ timezone: string; digestHour: number }>("/me").then(setMe).catch(() => {});
  }, []);

  if (!st) return <ScrollView style={s.screen} contentContainerStyle={s.pad}><ErrorText error={error} /></ScrollView>;
  const set = (patch: Partial<Settings>) => setSt({ ...st, ...patch });
  const setC = (k: string, v: string) => set({ candidate: { ...st.candidate, [k]: v } });
  const answers = (st.candidate.answers ?? {}) as Record<string, string>;
  const setAnswer = (q: string, v: string) => set({ candidate: { ...st.candidate, answers: { ...answers, [q]: v } } });

  async function save() {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await api("/settings", {
        method: "PUT",
        body: {
          llmProvider: st!.llmProvider, llmModel: st!.llmModel,
          ...(llmKey ? { llmApiKey: llmKey } : {}), ...(serpKey ? { serpApiKey: serpKey } : {}),
          candidate: st!.candidate,
          preferences: { ...st!.preferences, locations: locations.split(",").map((x) => x.trim()).filter(Boolean) },
          autoSubmit: st!.autoSubmit, autoEmailHr: st!.autoEmailHr, dailyApplyLimit: st!.dailyApplyLimit, agentEnabled: st!.agentEnabled,
        },
      });
      if (me) await api("/me", { method: "PUT", body: me });
      setLlmKey("");
      setSerpKey("");
      setMsg("Saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const toggle = (label: string, hint: string, value: boolean, onChange: (v: boolean) => void) => (
    <Row style={{ justifyContent: "space-between", marginBottom: 14 }}>
      <View style={{ flex: 1 }}>
        <Text style={s.body}>{label}</Text>
        <Text style={s.faint}>{hint}</Text>
      </View>
      <Switch value={value} onValueChange={onChange} />
    </Row>
  );

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Section title="AI">
        {st.sharedAi && !st.hasLlmKey && !ownKey ? (
          <Card style={{ backgroundColor: C.greenSoft }}>
            <Text style={s.title}>Included with the app</Text>
            <Text style={[s.sub, { marginTop: 4 }]}>
              The app&apos;s AI reads your resume, matches jobs, tailors resumes and writes cover letters. Nothing to set up.
            </Text>
            <Text style={{ fontFamily: F.bold, fontSize: 12.5, color: C.primary, marginTop: 10 }} onPress={() => setOwnKey(true)}>
              Use my own API key instead
            </Text>
          </Card>
        ) : (
          <>
            <Row style={{ flexWrap: "wrap", marginBottom: 12 }}>
              {PROVIDERS.map((p) => (
                <Pressable key={p.id} onPress={() => set({ llmProvider: p.id, llmModel: p.model || st.llmModel })}>
                  <Badge label={p.label} tone={st.llmProvider === p.id ? "applied" : "low"} />
                </Pressable>
              ))}
            </Row>
            <Field label="Model" value={st.llmModel} onChangeText={(llmModel) => set({ llmModel })} autoCapitalize="none" />
            <Field label="API key" value={llmKey} onChangeText={setLlmKey} secureTextEntry autoCapitalize="none"
              placeholder={st.hasLlmKey ? "•••••••• saved — type to replace" : "Paste your key"} hint="Stored encrypted on the server." />
            {st.sharedAi && st.hasLlmKey ? (
              <Button small kind="secondary" title="Remove my key and use the app's AI" onPress={async () => {
                await api("/settings", { method: "PUT", body: { clearLlmKey: true } });
                set({ hasLlmKey: false });
                setOwnKey(false);
              }} />
            ) : null}
          </>
        )}
        {st.sharedSearch && !st.hasSerpApiKey ? (
          <Text style={[s.faint, { marginTop: 4 }]}>Google Jobs search is included. Turn it on under Connected apps.</Text>
        ) : (
          <Field label="SerpApi key for Google Jobs (optional)" value={serpKey} onChangeText={setSerpKey} secureTextEntry autoCapitalize="none"
            placeholder={st.hasSerpApiKey ? "•••••••• saved" : "From serpapi.com"} />
        )}
      </Section>

      <Section title="Agent">
        {toggle("Agent on", "Searches, applies and reads your job mail every hour.", st.agentEnabled, (agentEnabled) => set({ agentEnabled }))}
        {toggle("Submit applications automatically", "Only on Greenhouse, Lever and Ashby forms with no captcha and every required question answered. When off, the agent prepares everything and you submit.", st.autoSubmit, (autoSubmit) => set({ autoSubmit }))}
        {toggle("Email HR automatically", "When a posting lists an HR email, the agent sends your default cover letter and tailored resume from your Gmail.", st.autoEmailHr, (autoEmailHr) => set({ autoEmailHr }))}
        <Field label="Most applications per day" value={String(st.dailyApplyLimit)} keyboardType="number-pad"
          onChangeText={(v) => set({ dailyApplyLimit: Number(v.replace(/\D/g, "")) || 0 })} />
        <Field label="Minimum match score (0–100)" value={String(st.preferences.min_match_score ?? 65)} keyboardType="number-pad"
          onChangeText={(v) => set({ preferences: { ...st.preferences, min_match_score: Number(v.replace(/\D/g, "")) || 0 } })} />
        <Field label="Most years of experience a role may ask" value={String(st.preferences.max_years_required ?? 2)} keyboardType="number-pad"
          onChangeText={(v) => set({ preferences: { ...st.preferences, max_years_required: Number(v.replace(/\D/g, "")) || 0 } })} />
        <Field label="Locations" value={locations} onChangeText={setLocations} placeholder="Bengaluru, Pune, Remote" />
      </Section>

      {me && (
        <Section title="Notifications">
          <Field label="Morning summary at (hour, 0–23)" value={String(me.digestHour)} keyboardType="number-pad"
            onChangeText={(v) => setMe({ ...me, digestHour: Math.min(23, Number(v.replace(/\D/g, "")) || 0) })} />
          <Field label="Time zone" value={me.timezone} onChangeText={(timezone) => setMe({ ...me, timezone })} autoCapitalize="none" hint="e.g. Asia/Kolkata" />
        </Section>
      )}

      <Section title="Your details (used to fill forms)">
        {CANDIDATE_FIELDS.map(([k, label]) => (
          <Field key={k} label={label} value={String(st.candidate[k] ?? "")} onChangeText={(v) => setC(k, v)}
            autoCapitalize={k.includes("name") ? "words" : "none"} />
        ))}
      </Section>

      {Object.keys(answers).length > 0 && (
        <Section title="Screening answers">
          <Text style={[s.faint, { marginBottom: 10 }]}>Used when an application form asks these questions.</Text>
          {Object.entries(answers).map(([q, a]) => (
            <Field key={q} label={q} value={a} onChangeText={(v) => setAnswer(q, v)} multiline={a.length > 60} />
          ))}
        </Section>
      )}

      <ErrorText error={error} />
      {msg ? <Text style={{ color: C.green, marginBottom: 8 }}>{msg}</Text> : null}
      <Button title="Save settings" onPress={save} busy={busy} />
    </ScrollView>
  );
}
