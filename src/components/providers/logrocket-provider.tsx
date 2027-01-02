"use client"

import { useEffect } from "react"
import LogRocket from "logrocket"
import type { User } from "@supabase/supabase-js"
import { recordingOptions } from "@/lib/logrocket-options"

// Initialize LogRocket only once
let logRocketInitialized = false

export function LogRocketProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    // Only initialize LogRocket in production or if explicitly enabled
    const appId = process.env.NEXT_PUBLIC_LOGROCKET_APP_ID
    const shouldInit = process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_LOGROCKET_ENABLED === "true"

    if (!appId || !shouldInit || logRocketInitialized) {
      return
    }

    try {
      LogRocket.init(appId, recordingOptions)

      logRocketInitialized = true
      console.log("LogRocket initialized")
    } catch (error) {
      console.error("Failed to initialize LogRocket:", error)
    }
  }, [])

  // Identification is optional. Keep the auth SDK off the critical path
  // for visitors and don't start an auth client just for disabled analytics.
  useEffect(() => {
    if (!logRocketInitialized) return
    let disposed = false
    let unsubscribe: (() => void) | undefined
    void import("@/lib/supabase/client").then(({ createClient }) => {
      if (disposed) return
      const { data: { subscription } } = createClient().auth.onAuthStateChange((_event, session) => {
        // This includes Supabase's INITIAL_SESSION event on a full page load.
        if (session?.user) identifyUser(session.user)
      })
      unsubscribe = () => subscription.unsubscribe()
    }).catch(error => console.error("Failed to start user identification:", error))

    return () => {
      disposed = true
      unsubscribe?.()
    }
  }, [])

  return <>{children}</>
}

function identifyUser(user: User) {
  if (!logRocketInitialized) return

  try {
    const traits: Record<string, string | number | boolean> = {
      name: user.user_metadata?.name || user.email?.split("@")[0] || "User",
      created_at: user.created_at,
    }
    
    // Only include email if it exists
    if (user.email) {
      traits.email = user.email
    }
    
    LogRocket.identify(user.id, traits)
  } catch (error) {
    console.error("Failed to identify user in LogRocket:", error)
  }
}


