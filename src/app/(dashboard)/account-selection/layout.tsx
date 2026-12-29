"use client"

import { useRouter } from "next/navigation"
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button"
import { LogOut } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { setTabBudget } from '@/lib/tab-budget'
import Link from "next/link"

export default function AccountSelectionLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const handleSignOut = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    setTabBudget(null)
    router.push('/login')
    router.refresh()
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="h-16 border-b flex items-center justify-between px-4 md:px-6">
        <Link href="/dashboard" className="flex items-center gap-2">
          <BrandLogo />
        </Link>
        <Button
          onClick={handleSignOut}
          variant="outline"
          size="sm"
        >
          <LogOut className="h-4 w-4 mr-2" />
          Sign Out
        </Button>
      </header>
      <main className="flex-1">
        {children}
      </main>
    </div>
  )
}
