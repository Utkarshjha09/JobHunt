import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { mailLabel } from "../../components/JobRow";
import { Badge, Chip, Empty, ErrorText, F, Monogram, Press, T, TabFrame, platformTheme, s, shadow } from "../../components/ui";
import type { Email, Platform } from "../../lib/api";
import { ago } from "../../lib/format";
import { useApi } from "../../lib/useApi";

const FILTERS = [
  { id: "", label: "All" },
  { id: "direction=in", label: "Received" },
  { id: "direction=out", label: "Sent" },
  { id: "kind=interview", label: "Interviews" },
  { id: "kind=assessment", label: "Tests" },
  { id: "kind=offer", label: "Offers" },
];

export default function Inbox() {
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, refreshing, refresh } = useApi<Email[]>(`/emails?${filter}`);
  const conns = useApi<Platform[]>("/connections");
  const gmail = conns.data?.find((c) => c.id === "gmail");
  const reloadAll = () => { refresh(); conns.refresh(); };

  return (
    <TabFrame title="Mail">
      <FlatList
        contentContainerStyle={s.tabPad}
        data={data ?? []}
        keyExtractor={(m) => m.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reloadAll} tintColor={T.indigo} />}
        ListHeaderComponent={
          <View style={{ marginBottom: 14 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
              {FILTERS.map((f) => <Chip key={f.id} label={f.label} active={filter === f.id} onPress={() => setFilter(f.id)} />)}
            </ScrollView>
            <ErrorText error={error} />
          </View>
        }
        ListEmptyComponent={data && conns.data ? (
          gmail?.connected ? (
            <Empty title={filter ? "Nothing here yet" : "No job mail yet"}
              text={`Gmail is connected${gmail.account ? ` (${gmail.account})` : ""}${gmail.lastSyncAt ? `, last checked ${ago(gmail.lastSyncAt)}` : ""}. Replies from HR, test invites, interviews and application confirmations show up here. Other mail is skipped.`} />
          ) : (
            <Empty title="No job mail yet" text="Connect Gmail and every reply, test invite and interview from HR lands here, sorted by company."
              action="Connect Gmail" onAction={() => router.push("/connections")} />
          )
        ) : undefined}
        renderItem={({ item: m }) => {
          const [label, tone] = mailLabel(m);
          const theme = platformTheme(m.platform);
          const who = m.company?.name ?? m.platform ?? (m.direction === "out" ? m.toAddr : m.fromAddr);
          const expanded = open === m.id;
          return (
            <Press onPress={() => setOpen(expanded ? null : m.id)} accessibilityLabel={`${label} from ${who}: ${m.subject}`} style={[s.card, shadow.soft]}>
              <View style={{ flexDirection: "row", gap: 12 }}>
                <Monogram name={who} theme={theme} size={38} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    {m.direction === "out" ? <Ionicons name="arrow-redo" size={12} color={T.cobalt} /> : null}
                    <Text style={[s.title, { flex: 1 }]} numberOfLines={1}>{who}</Text>
                    <Text style={{ fontFamily: F.semibold, fontSize: 11.5, color: T.muted }}>{ago(m.sentAt)}</Text>
                  </View>
                  <Text style={{ fontFamily: F.semibold, fontSize: 13, color: T.ink, marginTop: 2 }} numberOfLines={expanded ? undefined : 1}>{m.subject}</Text>
                  <Text style={[s.sub, { lineHeight: 18 }]} numberOfLines={expanded ? undefined : 2}>{m.summary || m.snippet}</Text>
                  <View style={{ flexDirection: "row", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                    <Badge label={label} tone={tone} />
                    {m.platform ? <Badge label={m.platform} theme={theme} /> : null}
                  </View>
                  {expanded && m.company ? (
                    <Pressable onPress={() => router.push(`/company/${m.company!.id}`)} style={{ marginTop: 10 }}>
                      <Text style={{ fontFamily: F.bold, fontSize: 12.5, color: T.cobalt }}>Open {m.company.name} →</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </Press>
          );
        }}
      />
    </TabFrame>
  );
}
