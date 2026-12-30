import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Badge, Button, Card, CloudStatusBanner, usePalette } from '@/components/ui';
import { Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';

const money = (value: string) => formatINR(BigInt(value));

export default function AccountsScreen() {
  const router = useRouter();
  const palette = usePalette();
  const { accountReconciliation: report, isSyncing, refresh } = useLedger();
  const balances = report?.balances;
  const total = balances?.reduce((sum, row) => sum + BigInt(row.currentBalancePaise), 0n);
  return (
    <ScrollView style={{backgroundColor:palette.background}} contentContainerStyle={styles.content}>
      <CloudStatusBanner />
      {balances && total !== undefined && report ? (
        <>
          <Card>
            <View style={styles.row}>
              <Text style={[styles.title,{color:palette.textSecondary}]}>Combined balance</Text>
              <Badge label={report.reconciled?'Reconciled':'Check needed'} tone={report.reconciled?'lent':'danger'}/>
            </View>
            <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.total,{color:palette.text}]}>{formatINR(total)}</Text>
            <Text style={{color:palette.textMuted}}>Cash, Bank and UPI. Cheques are included in Bank.</Text>
          </Card>
          {balances.map(row=>(
            <Card key={row.accountType}>
              <View style={styles.row}>
                <Text style={[styles.title,{color:palette.text}]}>{row.accountType==='CASH'?'Cash':row.accountType==='BANK'?'Bank':'UPI'}</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.amount,{color:palette.text}]}>{money(row.currentBalancePaise)}</Text>
              </View>
              <Text style={[styles.detail,{color:palette.textSecondary}]}>Received {money(row.receivedPaise)} / Paid {money(row.paidPaise)}</Text>
              {row.openingPaise!=='0' && <Text style={[styles.detail,{color:palette.textMuted}]}>Opening balance {money(row.openingPaise)}</Text>}
            </Card>
          ))}
          {!report.reconciled && <Text style={{color:palette.textSecondary}}>
            Some historical entries need review. Unassigned movements are excluded from these balances.
          </Text>}
        </>
      ):(
        <Card>
          <Text style={{color:palette.text}}>{isSyncing?'Loading balances...':'Connect to refresh your balances.'}</Text>
          <Button label="Refresh" disabled={isSyncing} onPress={()=>void refresh()}/>
        </Card>
      )}
      <Button label="View all transactions" variant="outline" onPress={()=>router.push('/transactions')}/>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content:{padding:Spacing.lg,gap:Spacing.md,paddingBottom:Spacing.xxxl},
  row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:12},
  title:{fontSize:16,fontWeight:'700'},
  total:{marginVertical:10,fontSize:32,fontWeight:'800',fontVariant:['tabular-nums']},
  amount:{flexShrink:1,fontSize:21,fontWeight:'700',fontVariant:['tabular-nums']},
  detail:{fontSize:13,marginTop:8,fontVariant:['tabular-nums']},
});
