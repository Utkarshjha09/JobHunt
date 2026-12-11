import Ionicons from "@expo/vector-icons/Ionicons";
import { router, type Href } from "expo-router";
import { useState, type ComponentProps } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { Deck, ErrorText, F, LinkText, Press, Switch, T, TabFrame, initials, platformTheme, s } from "../../components/ui";
import { api, type Platform, type Profile } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useApi } from "../../lib/useApi";

const LINKS: { href: Href; icon: ComponentProps<typeof Ionicons>["name"]; title: string; sub: string }[] = [
  { href: "/profiles", icon: "document-outline", title: "Resumes", sub: "One LaTeX resume per job profile" },
  { href: "/cover-letters", icon: "mail-open-outline", title: "Cover letters", sub: "Default letters for HR and companies" },
  { href: "/settings", icon: "options-outline", title: "Settings", sub: "AI provider, your details, auto-apply" },
];

export default function ProfileTab() {
  const { user, signOut } = useAuth();
  const { data, error, refreshing, refresh, reload } = useApi<Platform[]>("/connections");
  const { data: profiles } = useApi<Profile[]>("/profiles");
  const [pending, setPending] = useState<string | null>(null);

  const platforms = data ?? [];
  const connected = platforms.filter((p) => p.connected).length;

  async function toggle(p: Platform, on: boolean) {
    if (on && p.mode === "oauth") return router.push("/connections");
    setPending(p.id);
    try {
      if (on) await api(`/connections/${p.id}`, { body: {} });
      else await api(`/connections/${p.id}`, { method: "DELETE" });
      reload();
    } catch (e) {
      Alert.alert(`Couldn't update ${p.name}`, (e as Error).message);
    } finally {
      setPending(null);
    }
  }

  return (
    <TabFrame title="Profile">
      <ScrollView contentContainerStyle={s.tabPad} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={T.indigo} />}>
        {/* Account card */}
        <Deck>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
            <View style={{ width: 52, height: 52, borderRadius: 18, backgroundColor: T.cobalt, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ fontFamily: F.displayBold, fontSize: 17, color: "#fff" }}>{initials(user?.name)}</Text>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: F.displayBold, fontSize: 19, color: "#fff" }} numberOfLines={1}>{user?.name}</Text>
              <Text style={{ fontFamily: F.body, fontSize: 12.5, color: "rgba(255,255,255,0.7)" }} numberOfLines={1}>{user?.email}</Text>
              {profiles?.length ? (
                <Text style={{ fontFamily: F.semibold, fontSize: 11.5, color: T.mint, marginTop: 3 }} numberOfLines={1}>
                  {profiles.map((p) => p.name).join(" · ")}
                </Text>
              ) : null}
            </View>
            <Press onPress={signOut} accessibilityLabel="Sign out" style={{ backgroundColor: "rgba(255,255,255,0.12)", borderRadius: 999, paddingHorizontal: 13, paddingVertical: 7 }}>
              <Text style={{ fontFamily: F.semibold, fontSize: 11.5, color: "rgba(255,255,255,0.9)" }}>Sign out</Text>
            </Press>
          </View>
        </Deck>

        {/* Connected apps */}
        <View style={{ marginTop: 26, marginBottom: 12, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
          <View>
            <Text style={{ fontFamily: F.displayBold, fontSize: 18, color: T.ink }}>Connected apps</Text>
            <Text style={s.sub}>
              <Text style={{ fontFamily: F.semibold, color: T.ink }}>{connected}</Text> of {platforms.length} linked
            </Text>
          </View>
          <LinkText title="Manage" onPress={() => router.push("/connections")} />
        </View>
        <ErrorText error={error} />
        <View style={{ backgroundColor: T.pure, borderRadius: 16, borderWidth: 1, borderColor: T.divider, overflow: "hidden" }}>
          {platforms.map((p, i) => {
            const th = platformTheme(p.name);
            return (
              <View key={p.id} style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 13, borderTopWidth: i ? 1 : 0, borderTopColor: T.divider }}>
                <View style={{ width: 32, height: 32, borderRadius: 9, borderWidth: 1, borderColor: T.divider, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ fontFamily: F.bold, fontSize: 11.5, color: th.accent }}>{initials(p.name).toLowerCase()}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontFamily: F.medium, fontSize: 15, color: T.ink }} numberOfLines={1}>{p.name}</Text>
                  <Text style={{ fontFamily: F.body, fontSize: 11.5, color: T.muted }} numberOfLines={1}>
                    {pending === p.id ? "Updating…" : p.mode === "oauth" ? (p.account ?? "Reads job mail") : p.mode === "search" ? "Agent searches it daily" : "Tracked from your mail"}
                  </Text>
                </View>
                <Switch label={p.name} value={p.connected} disabled={pending === p.id} onChange={(on) => toggle(p, on)} />
              </View>
            );
          })}
        </View>

        {/* Workspace */}
        <Text style={{ fontFamily: F.displayBold, fontSize: 18, color: T.ink, marginTop: 26, marginBottom: 12 }}>Workspace</Text>
        <View style={{ backgroundColor: T.pure, borderRadius: 16, borderWidth: 1, borderColor: T.divider, overflow: "hidden" }}>
          {LINKS.map((l, i) => (
            <Pressable key={l.title} onPress={() => router.push(l.href)}
              style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: i ? 1 : 0, borderTopColor: T.divider }, pressed && { backgroundColor: T.canvas }]}>
              <Ionicons name={l.icon} size={19} color={T.indigo} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: F.medium, fontSize: 15, color: T.ink }}>{l.title}</Text>
                <Text style={{ fontFamily: F.body, fontSize: 12, color: T.muted }}>{l.sub}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={T.muted} />
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </TabFrame>
  );
}
