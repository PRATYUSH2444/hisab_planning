import { useMe, useTrips } from "@hisab/api-client";
import { formatMoney } from "@hisab/core";
import { useTranslation } from "react-i18next";
import { Pressable, SafeAreaView, ScrollView, Text, View } from "react-native";

export default function MobileHome() {
  const { t, i18n } = useTranslation();
  const me = useMe();
  const trips = useTrips();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#F6F5F1" }}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
        <Text style={{ fontSize: 24, fontWeight: "800", color: "#2B2A7A" }}>{t("app.name")}</Text>
        <View style={{ backgroundColor: "#2B2A7A", borderRadius: 20, padding: 20 }}>
          <Text style={{ color: "#C9C8F0", fontSize: 13 }}>{t("home.overall")}</Text>
          <Text style={{ color: "#FFFFFF", fontSize: 32, fontWeight: "800", marginTop: 4 }}>
            {formatMoney(0, me.data?.currency ?? "INR", i18n.language)}
          </Text>
        </View>
        {(trips.data ?? []).map((trip) => (
          <Pressable
            key={trip.id}
            style={{ backgroundColor: "#FFFFFF", borderRadius: 16, padding: 16, borderWidth: 1, borderColor: "#E7E5DF" }}
          >
            <Text style={{ fontSize: 16, fontWeight: "700", color: "#16152B" }}>{trip.name}</Text>
            <Text style={{ fontSize: 13, color: "#6B6A7A", marginTop: 2 }}>
              {t("common.members", { count: trip.memberCount })}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
