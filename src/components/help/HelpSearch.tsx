'use client';

import { useState, useMemo } from 'react';
import { Search, FileText, HelpCircle, BookOpen, Sparkles, WalletCards } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import Link from 'next/link';
import { helpPages } from '@/lib/help-pages';

const categoryIcons = {
  'Getting Started': BookOpen,
  'Features': FileText,
  'More Than One Budget': WalletCards,
  'Tutorials': BookOpen,
  'Wizards': Sparkles,
  'FAQ': HelpCircle,
  'Support': HelpCircle,
};

export function HelpSearch() {
  const [searchQuery, setSearchQuery] = useState('');

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) {
      return [];
    }

    const query = searchQuery.toLowerCase();
    
    return helpPages
      .filter(page => {
        const titleMatch = page.title.toLowerCase().includes(query);
        const categoryMatch = page.category.toLowerCase().includes(query);
        const keywordMatch = page.keywords.some(keyword => keyword.includes(query));
        
        return titleMatch || categoryMatch || keywordMatch;
      })
      .slice(0, 8); // Limit to 8 results
  }, [searchQuery]);

  return (
    <div className="relative">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          type="text"
          placeholder="Search help articles..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-9"
        />
      </div>

      {searchResults.length > 0 && (
        <Card className="absolute top-full mt-2 w-full z-50 shadow-lg">
          <CardContent className="p-2">
            <div className="space-y-1">
              {searchResults.map((result, index) => {
                const Icon = categoryIcons[result.category as keyof typeof categoryIcons] || FileText;
                return (
                  <Link
                    key={`${result.href}-${index}`}
                    href={result.href}
                    onClick={() => setSearchQuery('')}
                    className="block p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5">
                        <Icon className="h-4 w-4 text-muted-foreground" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm">{result.title}</div>
                        <div className="text-xs text-muted-foreground">{result.category}</div>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {searchQuery.trim() && searchResults.length === 0 && (
        <Card className="absolute top-full mt-2 w-full z-50 shadow-lg">
          <CardContent className="p-4 text-center text-sm text-muted-foreground">
            No results found for "{searchQuery}"
          </CardContent>
        </Card>
      )}
    </div>
  );
}


