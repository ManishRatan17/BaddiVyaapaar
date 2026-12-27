import { Tabs, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text } from 'react-native';

import { useClientOnlyValue } from '@/components/useClientOnlyValue';
import { usePalette } from '@/components/ui';
import { Radius } from '@/constants/Colors';

function QuickAddButton() {
  const router = useRouter();
  const palette = usePalette();

  return (
    <Pressable
      onPress={() => router.push('/modal')}
      accessibilityRole="button"
      accessibilityLabel="Add loan, person, or transaction"
      style={({ pressed }) => [
        styles.addButton,
        { backgroundColor: palette.tint, opacity: pressed ? 0.8 : 1 },
      ]}>
      <Text style={styles.addButtonText}>+ New</Text>
    </Pressable>
  );
}

export default function TabLayout() {
  const palette = usePalette();

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: palette.tint,
        tabBarInactiveTintColor: palette.tabIconDefault,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          marginTop: -2,
        },
        tabBarStyle: {
          backgroundColor: palette.surface,
          borderTopColor: palette.border,
          borderTopWidth: 1,
          height: 62,
          paddingTop: 6,
          paddingBottom: 8,
        },
        headerStyle: {
          backgroundColor: palette.surface,
        },
        headerShadowVisible: false,
        headerTitleStyle: {
          fontSize: 18,
          fontWeight: '700',
          color: palette.text,
          letterSpacing: -0.3,
        },
        headerTintColor: palette.text,
        headerShown: useClientOnlyValue(false, true),
        headerRight: () => <QuickAddButton />,
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          headerTitle: 'BaddiVyaapaar',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'house.fill', android: 'home', web: 'home' }}
              tintColor={color}
              size={22}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="lent"
        options={{
          title: 'Lent',
          headerTitle: 'Money Lent',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{
                ios: 'arrow.up.right.circle.fill',
                android: 'north_east',
                web: 'north_east',
              }}
              tintColor={color}
              size={22}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="borrowed"
        options={{
          title: 'Borrowed',
          headerTitle: 'Money Borrowed',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{
                ios: 'arrow.down.left.circle.fill',
                android: 'south_west',
                web: 'south_west',
              }}
              tintColor={color}
              size={22}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="people"
        options={{
          title: 'People',
          headerTitle: 'People',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'person.2.fill', android: 'group', web: 'group' }}
              tintColor={color}
              size={22}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="reports"
        options={{
          title: 'Reports',
          headerTitle: 'Reports',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{
                ios: 'chart.bar.fill',
                android: 'bar_chart',
                web: 'bar_chart',
              }}
              tintColor={color}
              size={22}
            />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  addButton: {
    marginRight: 16,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: Radius.pill,
  },
  addButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
});
