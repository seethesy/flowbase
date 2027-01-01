// Links that open the phone's own apps.

export const callLink = (phone: string) => `tel:${phone.replace(/[^\d+,;]/g, "")}`;

// Apple's devices open Maps. Elsewhere Google Maps opens, as its app where it is
// installed.
export function directionsLink(address: string, device = navigator.userAgent): string {
  const to = encodeURIComponent(address);
  return /iPhone|iPad|iPod|Macintosh/.test(device)
    ? `https://maps.apple.com/directions?destination=${to}`
    : `https://www.google.com/maps/dir/?api=1&destination=${to}`;
}
