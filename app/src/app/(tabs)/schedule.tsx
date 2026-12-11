import Ionicons from "@expo/vector-icons/Ionicons";
import DateTimePicker from "@react-native-community/datetimepicker";
import * as Calendar from "expo-calendar";
import * as Haptics from "expo-haptics";
import * as WebBrowser from "expo-web-browser";
import { useMemo, useState } from "react";
import { Alert, Platform, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import {
  Button, Chip, Empty, ErrorText, F, Field, Notice, Press, Row, Sheet, T, TabFrame, kindTheme, s, shadow,
} from "../../components/ui";
import { api, type EventItem } from "../../lib/api";
import { endOf, findClashes, nextFreeSlot } from "../../lib/clashes";
import { dayLabel, time, until } from "../../lib/format";
import { useApi } from "../../lib/useApi";

const KINDS = ["interview", "assessment", "quiz", "class", "deadline"] as const;
const dayKey = (iso: string) => new Date(iso).toDateString();
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

// SDK 58 calendar API: calendars are objects; the old *Async functions throw at runtime.
async function addToCalendar(e: EventItem) {
  const { status } = await Calendar.requestCalendarPermissions();
  if (status !== "granted") return Alert.alert("Calendar access is off", "Allow it in your phone settings to add events.");
  let cal: Calendar.ExpoCalendar | undefined;
  if (Platform.OS === "ios") {
    cal = Calendar.getDefaultCalendarSync();
  } else {
    const all = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
    cal = all.find((c) => c.allowsModifications && c.isPrimary) ?? all.find((c) => c.allowsModifications);
  }
  if (!cal) return Alert.alert("No writable calendar found on this phone.");
  const start = new Date(e.startsAt);
  await cal.createEvent({
    title: `${cap(e.kind)}: ${e.company?.name ?? e.title}`,
    startDate: start,
    endDate: e.endsAt ? new Date(e.endsAt) : new Date(start.getTime() + 60 * 60000),
    notes: [e.title, e.link, e.prepPlan].filter(Boolean).join("\n\n"),
    alarms: [{ relativeOffset: -60 }, { relativeOffset: -15 }],
  });
  Alert.alert("Added to your calendar");
}

export default function Schedule() {
  const { data, error, refreshing, refresh, reload } = useApi<EventItem[]>("/events?days=30");
  const [day, setDay] = useState<string>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("class");
  const [date, setDate] = useState(() => new Date(Date.now() + 86400000));
  const [picker, setPicker] = useState<"date" | "time" | null>(null);
  const [saving, setSaving] = useState(false);

  const events = useMemo(() => data ?? [], [data]);
  const clashes = useMemo(() => findClashes(events), [events]);
  const clashOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of clashes) {
      m.set(c.keep.id, c.move.company?.name ?? c.move.title);
      m.set(c.move.id, c.keep.company?.name ?? c.keep.title);
    }
    return m;
  }, [clashes]);

  const days = useMemo(() => {
    const m = new Map<string, { iso: string; count: number; clash: boolean }>();
    for (const e of events) {
      const k = dayKey(e.startsAt);
      const d = m.get(k) ?? { iso: e.startsAt, count: 0, clash: false };
      d.count++;
      d.clash ||= clashOf.has(e.id);
      m.set(k, d);
    }
    return [...m.entries()];
  }, [events, clashOf]);

  const groups = useMemo(() => days.filter(([k]) => day === "all" || k === day).map(([k, d]) => ({
    key: k, label: dayLabel(d.iso), items: events.filter((e) => dayKey(e.startsAt) === k),
  })), [days, day, events]);

  async function move(e: EventItem) {
    const slot = nextFreeSlot(e, events);
    if (!slot) return Alert.alert("No free slot that day", "Everything between 9 AM and 9 PM is taken. Move it to another day from your calendar.");
    const length = endOf(e) - new Date(e.startsAt).getTime();
    await api(`/events/${e.id}`, {
      method: "PATCH",
      body: { startsAt: slot.toISOString(), endsAt: e.endsAt ? new Date(slot.getTime() + length).toISOString() : undefined },
    });
    if (e.kind === "interview") Alert.alert("Moved on your schedule", "Email the recruiter so the interview time really changes.");
    reload();
  }

  async function save() {
    setSaving(true);
    try {
      await api("/events", { body: { title: title.trim(), kind, startsAt: date.toISOString() } });
      setAdding(false);
      setTitle("");
      reload();
    } catch (e) {
      Alert.alert("Couldn't save", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const first = clashes[0];

  return (
    <TabFrame title="Schedule">
      <ScrollView contentContainerStyle={s.tabPad} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={T.indigo} />}>
        {/* Day strip */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4, paddingRight: 8 }} style={{ flex: 1 }}>
            {[["all", { iso: "", count: events.length, clash: clashes.length > 0 }] as const, ...days].map(([k, d]) => {
              const active = day === k;
              const dt = d.iso ? new Date(d.iso) : null;
              return (
                <Press key={k} onPress={() => { if (day !== k) { void Haptics.selectionAsync(); setDay(k); } }} accessibilityLabel={k === "all" ? "All days" : dayLabel(d.iso)}
                  style={[{ width: 52, height: 58, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: active ? T.indigo : T.pure },
                    active ? { boxShadow: "0px 8px 18px -6px rgba(27,34,66,0.45)" } : shadow.hair]}>
                  <Text style={{ fontFamily: F.bold, fontSize: 9.5, letterSpacing: 0.6, color: active ? "rgba(255,255,255,0.7)" : T.muted }}>
                    {dt ? dt.toLocaleDateString(undefined, { weekday: "short" }).toUpperCase() : "ALL"}
                  </Text>
                  <Text style={{ fontFamily: F.displayBold, fontSize: 17, color: active ? "#fff" : T.ink }}>{dt ? dt.getDate() : d.count}</Text>
                  <View style={{ width: 6, height: 6, borderRadius: 3, marginTop: 1, backgroundColor: d.clash ? T.coral : active ? T.tealBright : "rgba(14,138,114,0.6)" }} />
                </Press>
              );
            })}
          </ScrollView>
          <Press scale={0.92} onPress={() => setAdding(true)} accessibilityLabel="Add to schedule" hitSlop={4}
            style={[{ width: 44, height: 44, borderRadius: 22, backgroundColor: T.cobalt, alignItems: "center", justifyContent: "center" }, shadow.cta]}>
            <Ionicons name="add" size={22} color="#fff" />
          </Press>
        </View>

        <ErrorText error={error} />

        <View style={{ marginTop: 14 }}>
          {first ? (
            <Notice color={T.coral} action="Move" onAction={() => move(first.move)}>
              <Text numberOfLines={1} style={{ fontFamily: F.semibold, fontSize: 13, color: T.ink }}>
                {first.keep.company?.name ?? first.keep.title} & {first.move.company?.name ?? first.move.title} overlap ({first.overlapMinutes}m)
              </Text>
              <Text numberOfLines={1} style={{ fontFamily: F.body, fontSize: 12, color: T.slate, marginTop: 1 }}>
                {first.keep.company?.name ?? first.keep.title} matters more. Move the other one?
              </Text>
            </Notice>
          ) : events.length ? (
            <Notice color={T.teal}>
              <Text style={{ fontFamily: F.medium, fontSize: 13, color: T.teal }}>No overlaps. Everything fits.</Text>
            </Notice>
          ) : null}
        </View>

        {data && !events.length ? (
          <Empty title="Nothing scheduled" text="Interviews, tests and quizzes from your mail appear here, each with a plan to prepare. Add classes yourself with +." />
        ) : null}

        {/* Time river */}
        {groups.map((g) => (
          <View key={g.key} style={{ marginTop: 20 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <Text style={{ fontFamily: F.displayBold, fontSize: 17, color: T.ink, letterSpacing: -0.3 }}>{g.label}</Text>
              <View style={{ backgroundColor: T.mist, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 }}>
                <Text style={{ fontFamily: F.semibold, fontSize: 11.5, color: T.slate }}>{g.items.length} {g.items.length === 1 ? "item" : "items"}</Text>
              </View>
            </View>

            {g.items.map((e, i) => {
              const clashWith = clashOf.get(e.id);
              const th = clashWith ? { accent: T.coral, soft: T.coralSoft, text: T.coral } : kindTheme(e.kind);
              const last = i === g.items.length - 1;
              const expanded = open === e.id;
              return (
                <View key={e.id} style={{ flexDirection: "row", gap: 8 }}>
                  <View style={{ width: 58, paddingTop: 10, alignItems: "flex-end" }}>
                    <Text style={{ fontFamily: F.displayBold, fontSize: 12.5, color: clashWith ? T.coral : T.ink }}>{time(e.startsAt)}</Text>
                    {e.kind !== "deadline" ? <Text style={{ fontFamily: F.medium, fontSize: 11, color: T.muted, marginTop: 3 }}>{time(new Date(endOf(e)).toISOString())}</Text> : null}
                  </View>
                  <View style={{ width: 18, alignItems: "center" }}>
                    <View style={{ marginTop: 12, width: 12, height: 12, borderRadius: 6, backgroundColor: th.accent }} />
                    {!last ? <View style={{ marginTop: 4, width: 2, flex: 1, borderRadius: 1, backgroundColor: clashWith ? "rgba(220,58,50,0.4)" : T.divider }} /> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                  <Press onPress={() => setOpen(expanded ? null : e.id)} accessibilityLabel={`${cap(e.kind)}, ${e.company?.name ?? e.title}, ${expanded ? "hide" : "show"} details`}
                    style={{ backgroundColor: th.soft, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 12 }}>
                    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontFamily: F.displayBold, fontSize: 15.5, color: T.ink }} numberOfLines={1}>{e.company?.name ?? e.platform ?? e.title}</Text>
                        <Text style={{ fontFamily: F.medium, fontSize: 13, color: T.slate }} numberOfLines={expanded ? undefined : 1}>{cap(e.kind)} · {e.title}</Text>
                      </View>
                      <View style={{ backgroundColor: "rgba(255,255,255,0.8)", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 }}>
                        <Text style={{ fontFamily: F.bold, fontSize: 11, color: th.text }}>{e.platform ?? until(e.startsAt)}</Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: "row", gap: 12, marginTop: 8 }}>
                      <Text style={{ fontFamily: F.medium, fontSize: 12, color: T.slate }}>{until(e.startsAt)}</Text>
                      <Text style={{ fontFamily: F.semibold, fontSize: 12, color: e.priority === "high" ? T.coral : T.slate }}>{cap(e.priority)} priority</Text>
                    </View>

                    {clashWith && !expanded ? (
                      <View style={{ marginTop: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "rgba(255,255,255,0.9)", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 }}>
                        <Text style={{ fontFamily: F.semibold, fontSize: 12, color: T.coral }}>Clashes with {clashWith}</Text>
                        <Button small kind="dark" title="Move" onPress={() => move(e)} />
                      </View>
                    ) : null}

                    {expanded ? (
                      <View style={{ marginTop: 12, gap: 10 }}>
                        <View style={{ backgroundColor: "rgba(255,255,255,0.85)", borderRadius: 12, padding: 12 }}>
                          <Text style={{ fontFamily: F.displayBold, fontSize: 14, color: T.ink, marginBottom: 4 }}>How to prepare</Text>
                          <Text style={[s.body, { fontSize: 13.5 }]}>{e.prepPlan || "The agent is writing this. Pull down to refresh in a minute."}</Text>
                        </View>
                        <Row style={{ flexWrap: "wrap" }}>
                          {e.link ? <Button small title="Open link" icon="open-outline" onPress={() => WebBrowser.openBrowserAsync(e.link!)} /> : null}
                          <Button small kind="secondary" title="Add to calendar" icon="calendar-outline" onPress={() => addToCalendar(e)} />
                          {clashWith ? <Button small kind="dark" title="Move" onPress={() => move(e)} /> : null}
                          <Button small kind="danger" title="Delete" onPress={async () => { await api(`/events/${e.id}`, { method: "DELETE" }); reload(); }} />
                        </Row>
                      </View>
                    ) : null}
                  </Press>
                  </View>
                </View>
              );
            })}
          </View>
        ))}
      </ScrollView>

      <Sheet open={adding} onClose={() => setAdding(false)} title="Add to schedule">
        <Field onCanvas={false} label="What is it?" value={title} onChangeText={setTitle} placeholder="e.g. SQL class, Unstop quiz" />
        <Text style={s.label}>Type</Text>
        <Row style={{ flexWrap: "wrap", marginBottom: 14 }}>
          {KINDS.map((k) => <Chip key={k} label={cap(k)} active={kind === k} theme={kindTheme(k)} onPress={() => setKind(k)} />)}
        </Row>
        <Row style={{ marginBottom: 18 }}>
          <View style={{ flex: 1 }}>
            <Text style={s.label}>Day</Text>
            <Pressable onPress={() => setPicker("date")} style={{ backgroundColor: T.canvas, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12 }}>
              <Text style={{ fontFamily: F.semibold, fontSize: 14, color: T.ink }}>{date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</Text>
            </Pressable>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.label}>Start time</Text>
            <Pressable onPress={() => setPicker("time")} style={{ backgroundColor: T.canvas, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12 }}>
              <Text style={{ fontFamily: F.semibold, fontSize: 14, color: T.ink }}>{time(date.toISOString())}</Text>
            </Pressable>
          </View>
        </Row>
        {picker && <DateTimePicker value={date} mode={picker} onChange={(_, d) => { setPicker(null); if (d) setDate(d); }} />}
        <Button title="Save & check overlaps" onPress={save} busy={saving} disabled={!title.trim()} />
      </Sheet>
    </TabFrame>
  );
}
