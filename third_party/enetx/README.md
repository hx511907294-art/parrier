# enetx/http, http2 and http3

Exact copies of three modules that `github.com/enetx/surf` needs. Their
repositories are gone from GitHub and the Go module proxy no longer serves them
(seen 2026-12-26), so `go.mod` points here with `replace`.

| Folder | Version | `go.sum` hash of the original | Derived from | License |
| --- | --- | --- | --- | --- |
| `http` | v1.0.29 | `h1:B+NVXEN7vTAVYI+kZbx06Jqh/WwhHfUT8nG6OiRpQ78=` | Go `net/http` | [LICENSE-go](LICENSE-go) |
| `http2` | v1.0.26 | `h1:wy3lYGVwnIUY4Q+gyPPQCJ1a+BMXD1B7Unpyc/Csrxc=` | `golang.org/x/net/http2` | [LICENSE-go](LICENSE-go) |
| `http3` | v1.0.9 | `h1:TN/QdJNu463zgyJc84XqHevjaOkXGc6Suq+u32v1cvU=` | `quic-go/http3` | [LICENSE-quic-go](LICENSE-quic-go) |

The modules were published without a license file. The licenses here are those
of the projects they derive from.

Do not edit or format these files. Security fixes made to Go or quic-go do not
arrive by themselves: move `surf` to a version, or a library, that is published
again, then delete this folder and the `replace` lines.
