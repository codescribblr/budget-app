import Link from "next/link";
import { AlwaysAskMerchants } from "@/components/new-look/settings/always-ask";
import View from "@/components/settings/MerchantGroupsSettings";
export default function Page() {
  return (
    <>
      <AlwaysAskMerchants />
      <View />
      <p className="nl-footnote">
        Need to correct a merchant?{" "}
        <Link href="/new/transactions">Open transactions →</Link>
      </p>
    </>
  );
}
