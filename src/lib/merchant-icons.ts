import { createElement, type SVGProps } from 'react';
import catalog from '../../public/merchant-icons/index.json';

const positions = new Map(catalog.names.map((name, index) => [name, index]));

export interface MerchantIcon {
  name: string; // Component name (e.g., 'SiAmazon')
  displayName: string; // Human-readable name (e.g., 'Amazon')
  keywords: string[]; // Search keywords
}

/**
 * Convert component name to display name
 * Examples: SiAmazon -> Amazon, SiAmericanexpress -> American Express
 */
function componentNameToDisplayName(componentName: string): string {
  // Remove 'Si' prefix
  let name = componentName.replace(/^Si/, '');
  
  // Handle common patterns
  // Convert camelCase to Title Case with spaces
  name = name.replace(/([a-z])([A-Z])/g, '$1 $2');
  
  // Handle special cases
  const specialCases: Record<string, string> = {
    'Americanexpress': 'American Express',
    'Applepay': 'Apple Pay',
    'Googlepay': 'Google Pay',
    'Amazonaws': 'Amazon Web Services',
    'Ubereats': 'Uber Eats',
    'Pizzahut': 'Pizza Hut',
    'HomeDepot': 'Home Depot',
    'Wholefoods': 'Whole Foods',
    'Atandt': 'AT&T',
    'Tmobile': 'T-Mobile',
    'Mastercard': 'Mastercard',
    'Paypal': 'PayPal',
    'Mcdonalds': 'McDonald\'s',
    'Dominos': 'Domino\'s',
  };
  
  if (specialCases[name]) {
    return specialCases[name];
  }
  
  // Capitalize first letter of each word
  return name
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Generate search keywords from component name and display name
 */
function generateKeywords(componentName: string, displayName: string): string[] {
  const keywords: string[] = [];
  
  // Add display name variations
  keywords.push(displayName.toLowerCase());
  
  // Add component name without 'Si' prefix
  const nameWithoutPrefix = componentName.replace(/^Si/, '').toLowerCase();
  keywords.push(nameWithoutPrefix);
  
  // Split camelCase and add parts
  const camelCaseParts = nameWithoutPrefix.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(' ');
  keywords.push(...camelCaseParts);
  
  // Add common variations
  if (nameWithoutPrefix.includes('pay')) {
    keywords.push('payment', 'pay');
  }
  if (nameWithoutPrefix.includes('card')) {
    keywords.push('credit', 'card', 'payment');
  }
  if (nameWithoutPrefix.includes('food') || nameWithoutPrefix.includes('restaurant') || nameWithoutPrefix.includes('cafe')) {
    keywords.push('food', 'restaurant', 'dining');
  }
  if (nameWithoutPrefix.includes('store') || nameWithoutPrefix.includes('shop') || nameWithoutPrefix.includes('retail')) {
    keywords.push('store', 'retail', 'shopping', 'ecommerce');
  }
  if (nameWithoutPrefix.includes('gas') || nameWithoutPrefix.includes('fuel') || nameWithoutPrefix.includes('station')) {
    keywords.push('gas', 'fuel', 'gas station');
  }
  if (nameWithoutPrefix.includes('hotel') || nameWithoutPrefix.includes('travel') || nameWithoutPrefix.includes('booking')) {
    keywords.push('travel', 'hotel', 'accommodation');
  }
  if (nameWithoutPrefix.includes('bank') || nameWithoutPrefix.includes('financial')) {
    keywords.push('bank', 'financial', 'banking');
  }
  if (nameWithoutPrefix.includes('phone') || nameWithoutPrefix.includes('mobile') || nameWithoutPrefix.includes('telecom')) {
    keywords.push('phone', 'mobile', 'telecom', 'cellular');
  }
  if (nameWithoutPrefix.includes('streaming') || nameWithoutPrefix.includes('video') || nameWithoutPrefix.includes('music')) {
    keywords.push('streaming', 'entertainment', 'media');
  }
  
  // Remove duplicates and empty strings
  return Array.from(new Set(keywords.filter(k => k.length > 0)));
}

function getAllSimpleIcons(): MerchantIcon[] {
  return catalog.names.map(name => {
    const displayName = componentNameToDisplayName(name);
    return { name, displayName, keywords: generateKeywords(name, displayName) };
  }).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/**
 * Cache all icons to avoid recomputing on every call
 */
let cachedIcons: MerchantIcon[] | null = null;

/**
 * Get all merchant icons (cached)
 */
export function getAllMerchantIcons(): MerchantIcon[] {
  if (!cachedIcons) {
    cachedIcons = getAllSimpleIcons();
  }
  return cachedIcons;
}

/**
 * Get the icon component by name
 */
export function getIconComponent(iconName: string) {
  const position = positions.get(iconName);
  if (position === undefined) return null;
  const sheet = catalog.sheets[Math.floor(position / catalog.size)];
  const href = `/merchant-icons/${sheet}#${iconName}`;
  return function MerchantGlyph(props: SVGProps<SVGSVGElement>) {
    return createElement('svg', { role: 'img', fill: 'currentColor', width: '1em', height: '1em', ...props },
      createElement('use', { href }));
  };
}

/**
 * Search icons by query string
 * Searches across display name, component name, and keywords
 */
export function searchIcons(query: string): MerchantIcon[] {
  const allIcons = getAllMerchantIcons();
  
  if (!query.trim()) {
    return allIcons;
  }
  
  const lowerQuery = query.toLowerCase().trim();
  const queryTerms = lowerQuery.split(/\s+/); // Split into multiple search terms
  
  return allIcons.filter(icon => {
    const searchableText = [
      icon.displayName.toLowerCase(),
      icon.name.toLowerCase(),
      ...icon.keywords,
    ].join(' ');
    
    // Check if all query terms match (AND logic)
    return queryTerms.every(term => searchableText.includes(term));
  });
}

/**
 * Get icon count for display purposes
 */
export function getIconCount(): number {
  return getAllMerchantIcons().length;
}
