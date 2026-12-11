import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import {
  Badge, Button, Chip, Empty, ErrorText, F, Field, Monogram, Press, Sheet, T, TabFrame, s, shadow,
} from "../../components/ui";
import { api, type Company } from "../../lib/api";
import { when } from "../../lib/format";
import { useApi } from "../../lib/useApi";

const STAGES = ["all", "applied", "assessment", "interview", "offer", "rejected"] as const;
const STAGE_THEME = {
  found: { accent: T.slate, soft: T.mist, text: T.slate },
  matched: { accent: T.cobalt, soft: T.cobaltSoft, text: "#2442CC" },
  applied: { accent: T.cobalt, soft: T.cobaltSoft, text: "#2442CC" },
  assessment: { accent: T.marigold, soft: T.marigoldSoft, text: "#A15E06" },
  interview: { accent: T.plum, soft: T.plumSoft, text: "#5726B3" },
  offer: { accent: T.teal, soft: T.tealSoft, text: "#0B6E5B" },
  rejected: { accent: T.coral, soft: T.coralSoft, text: "#B32A23" },
} as const;
const stageTheme = (st: string) => STAGE_THEME[st as keyof typeof STAGE_THEME] ?? STAGE_THEME.found;

export default function Companies() {
  const { data, error, refreshing, refresh, reload } = useApi<Company[]>("/companies");
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState<(typeof STAGES)[number]>("all");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter((c) => (stage === "all" || c.stage === stage) && (!q || c.name.toLowerCase().includes(q)));
  }, [data, query, stage]);

  async function add() {
    setBusy(true);
    setAddError(null);
    try {
      await api("/companies", { body: { name: name.trim(), careersUrl: url.trim() } });
      setName("");
      setUrl("");
      setAdding(false);
      reload();
    } catch (e) {
      setAddError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <TabFrame title="Companies">
      <FlatList
        contentContainerStyle={s.tabPad}
        data={list}
        keyExtractor={(c) => c.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={T.indigo} />}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={{ marginBottom: 14, gap: 12 }}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={[{ flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: T.pure, borderRadius: 16, paddingHorizontal: 14 }, shadow.hair]}>
                <Ionicons name="search" size={14} color={T.slate} />
                <TextInput value={query} onChangeText={setQuery} placeholder="Search companies…" placeholderTextColor={T.muted}
                  style={{ flex: 1, paddingVertical: 11, paddingHorizontal: 10, fontFamily: F.body, fontSize: 14, color: T.ink }} />
              </View>
              <Press scale={0.94} onPress={() => setAdding(true)} accessibilityLabel="Add a company"
                style={[{ width: 48, height: 48, borderRadius: 14, backgroundColor: T.cobalt, alignItems: "center", justifyContent: "center" }, shadow.cta]}>
                <Ionicons name="add" size={20} color="#fff" />
              </Press>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
              {STAGES.map((st) => (
                <Chip key={st} label={st === "all" ? `All ${data?.length ?? ""}` : st.charAt(0).toUpperCase() + st.slice(1)}
                  active={stage === st} onPress={() => setStage(st)} />
              ))}
            </ScrollView>
            <ErrorText error={error} />
          </View>
        }
        ListEmptyComponent={data ? (
          data.length ? <Empty text="No companies match." /> : (
            <Empty title="Add companies you like" text="The agent checks each one every hour, lists every open role and applies to the ones that match your resumes."
              action="Add a company" onAction={() => setAdding(true)} />
          )
        ) : undefined}
        renderItem={({ item: c }) => {
          const th = stageTheme(c.stage);
          return (
            <Press onPress={() => router.push(`/company/${c.id}`)} accessibilityLabel={c.name} style={[s.card, shadow.soft]}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Monogram name={c.name} theme={th} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.title} numberOfLines={1}>{c.name}</Text>
                  <Text style={[s.sub, { marginTop: 1 }]} numberOfLines={1}>
                    {!c.watching ? "Not watching" : c.boardFound === "not found" ? "Jobs board not found" : !c.boardFound ? "Searching…" : `${c._count.jobs} open roles`}
                  </Text>
                </View>
                <Badge label={c.stage} theme={th} />
              </View>
              <View style={{ flexDirection: "row", marginTop: 14, gap: 8 }}>
                {[[c.matched, "match"], [c.applied, "applied"], [c._count.emails, "mails"]].map(([n, label]) => (
                  <View key={label} style={{ flex: 1, backgroundColor: T.canvas, borderRadius: 12, paddingVertical: 8, alignItems: "center" }}>
                    <Text style={{ fontFamily: F.displayBold, fontSize: 16, color: T.ink }}>{n}</Text>
                    <Text style={{ fontFamily: F.medium, fontSize: 11, color: T.muted }}>{label}</Text>
                  </View>
                ))}
              </View>
              {c.nextEvent ? (
                <Text style={{ marginTop: 10, fontFamily: F.semibold, fontSize: 12.5, color: T.plum }}>
                  Next: {c.nextEvent.kind} · {when(c.nextEvent.startsAt)}
                </Text>
              ) : null}
            </Press>
          );
        }}
      />

      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a company">
        <Field onCanvas={false} label="Company name" value={name} onChangeText={setName} placeholder="e.g. Razorpay" autoFocus />
        <Field onCanvas={false} label="Careers page (optional)" value={url} onChangeText={setUrl} autoCapitalize="none" keyboardType="url"
          hint="Only needed if the agent can't find their jobs from the name." />
        <ErrorText error={addError} />
        <Button title="Add & search roles" onPress={add} busy={busy} disabled={!name.trim()} />
      </Sheet>
    </TabFrame>
  );
}
