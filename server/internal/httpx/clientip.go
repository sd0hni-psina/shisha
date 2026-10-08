package httpx

import (
	"context"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"
)

// LookupFunc resolves a host name to its addresses; production passes net.DefaultResolver.LookupNetIP.
type LookupFunc func(ctx context.Context, network, host string) ([]netip.Addr, error)

const (
	proxyCacheTTL      = 60 * time.Second
	proxyRetryAfter    = time.Second
	proxyLookupTimeout = time.Second
)

// ProxyTrust recognizes the reverse proxy whose X-Forwarded-For names the client (tech.md §8 v10). The
// proxy is TRUSTED_PROXY: an IP, or a host name such as the compose service caddy, whose address
// changes whenever its container is recreated. A nil or empty ProxyTrust trusts nobody.
type ProxyTrust struct {
	host   string
	fixed  netip.Addr
	lookup LookupFunc
	now    func() time.Time

	mu         sync.Mutex
	addrs      []netip.Addr
	resolvedAt time.Time
	triedAt    time.Time
}

func NewProxyTrust(host string, lookup LookupFunc, now func() time.Time) *ProxyTrust {
	p := &ProxyTrust{host: host, lookup: lookup, now: now}
	if addr, err := netip.ParseAddr(host); err == nil {
		p.fixed = addr.Unmap().WithZone("")
	}
	return p
}

// Trusts reports whether a connection from addr comes from the proxy. A name is resolved again when its
// addresses are older than a minute, or at most once a second when an unknown address connects; a
// failed lookup keeps the previous addresses, so a DNS hiccup does not merge every client into the proxy.
func (p *ProxyTrust) Trusts(ctx context.Context, addr netip.Addr) bool {
	if p == nil || p.host == "" {
		return false
	}
	addr = addr.Unmap().WithZone("")
	if p.fixed.IsValid() {
		return addr == p.fixed
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	known := slices.Contains(p.addrs, addr)
	fresh := !p.resolvedAt.IsZero() && now.Sub(p.resolvedAt) < proxyCacheTTL
	if (known && fresh) || (!p.triedAt.IsZero() && now.Sub(p.triedAt) < proxyRetryAfter) {
		return known
	}
	p.triedAt = now
	lookupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), proxyLookupTimeout)
	defer cancel()
	found, err := p.lookup(lookupCtx, "ip", p.host)
	if err != nil || len(found) == 0 {
		return known
	}
	p.addrs = p.addrs[:0]
	for _, a := range found {
		p.addrs = append(p.addrs, a.Unmap().WithZone(""))
	}
	p.resolvedAt = now
	return slices.Contains(p.addrs, addr)
}

type proxyTrustKey struct{}

// WithProxyTrust hands the trusted proxy to ClientAddr in the handlers below.
func WithProxyTrust(trust *ProxyTrust) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), proxyTrustKey{}, trust)))
		})
	}
}

// ClientAddr is the address the rate limits count (tech.md §8 v10): the address of the connection, or
// the rightmost X-Forwarded-For value when the connection comes from the trusted proxy, since the proxy
// appended that value itself. Anything else in the header may come from the client and is ignored.
func ClientAddr(r *http.Request) netip.Addr {
	conn := connAddr(r.RemoteAddr)
	trust, _ := r.Context().Value(proxyTrustKey{}).(*ProxyTrust)
	if !trust.Trusts(r.Context(), conn) {
		return conn
	}
	if fwd, ok := rightmostForwarded(r.Header.Values("X-Forwarded-For")); ok {
		return fwd
	}
	return conn
}

// connAddr parses RemoteAddr, which net/http fills as ip:port; the zero Addr stands for anything else.
func connAddr(remote string) netip.Addr {
	if ap, err := netip.ParseAddrPort(remote); err == nil {
		return ap.Addr().Unmap()
	}
	if addr, err := netip.ParseAddr(remote); err == nil {
		return addr.Unmap()
	}
	return netip.Addr{}
}

// rightmostForwarded returns the last address of the X-Forwarded-For lines, which may repeat.
func rightmostForwarded(lines []string) (netip.Addr, bool) {
	if len(lines) == 0 {
		return netip.Addr{}, false
	}
	parts := strings.Split(lines[len(lines)-1], ",")
	last := strings.TrimSpace(parts[len(parts)-1])
	if addr, err := netip.ParseAddr(last); err == nil {
		return addr.Unmap(), true
	}
	if ap, err := netip.ParseAddrPort(last); err == nil {
		return ap.Addr().Unmap(), true
	}
	return netip.Addr{}, false
}
