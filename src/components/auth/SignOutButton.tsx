'use client';

import { useRouter } from 'next/navigation';
import { signOut } from '@/lib/sign-out';
import { Button } from '@/components/ui/button';
import { LogOut } from 'lucide-react';

export default function SignOutButton() {
  const router = useRouter();

  const handleSignOut = async () => {
    await signOut();
    router.push('/login');
    router.refresh();
  };

  return (
    <Button 
      onClick={handleSignOut} 
      variant="outline" 
      size="sm"
      className="md:size-default"
    >
      <LogOut className="h-4 w-4 mr-2" />
      Sign Out
    </Button>
  );
}


