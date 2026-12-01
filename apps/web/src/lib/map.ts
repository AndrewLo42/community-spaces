/** A map search for free-text places; "Online" and friends aren't on a map. */
export function mapHref(location: string) {
  if (!location || /^(online|virtual|zoom|tbd)$/i.test(location.trim())) return null;
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: location })}`;
}
