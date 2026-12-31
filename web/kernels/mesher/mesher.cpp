// Yansys's mesher: a part's triangles, in the runs that are its CAD faces (as Caliper reads them), to second-order
// tetrahedra for CalculiX (C3D10), each boundary triangle keeping the face it's on, so loads stay on the faces they were
// put on. The part's triangles are what CAD draws with, long and thin, so the surface is remeshed first (Botsch and
// Kobbelt's isotropic remeshing: split, collapse, flip, smooth), finer where it curves and on the faces asked for, never
// across an edge between faces; then TetGen fills it, keeping the surface as it is. Where the remeshed surface can't be
// filled (it cuts itself, at a thin gap), TetGen gets the part's own triangles instead, and says so (`fallback`).
//
// Built by build.py into web/src/yansys/kernels; docs/yansys.md, "A solve", has the why.

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <map>
#include <string>
#include <unordered_map>
#include <vector>

#include "tetgen.h"

namespace {

struct V3 {
    double x = 0, y = 0, z = 0;
};
V3 operator+(V3 a, V3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
V3 operator-(V3 a, V3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
V3 operator*(V3 a, double s) { return {a.x * s, a.y * s, a.z * s}; }
double dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
V3 cross(V3 a, V3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
double norm(V3 a) { return std::sqrt(dot(a, a)); }
V3 unit(V3 a) {
    double n = norm(a);
    return n > 0 ? a * (1 / n) : a;
}

struct Tri {
    int v[3];
    int face;
    bool dead = false;
};

using Key = uint64_t;
Key edgeKey(int a, int b) {
    if (a > b) std::swap(a, b);
    return (Key(uint32_t(a)) << 32) | uint32_t(b);
}

struct Edge {
    int t[2] = {-1, -1};
    int count = 0;
};
using Edges = std::unordered_map<Key, Edge>;

const double SHARP = std::cos(40 * M_PI / 180);  // two triangles of a face that turn more than this keep their edge

struct Surface {
    std::vector<V3> p;
    std::vector<double> size;  // the edge length wanted at each vertex
    std::vector<Tri> t;

    V3 normal(const Tri& a) const { return cross(p[a.v[1]] - p[a.v[0]], p[a.v[2]] - p[a.v[0]]); }

    Edges edges() const {
        Edges e;
        e.reserve(t.size() * 2);
        for (int i = 0; i < int(t.size()); i++) {
            if (t[i].dead) continue;
            for (int k = 0; k < 3; k++) {
                Edge& one = e[edgeKey(t[i].v[k], t[i].v[(k + 1) % 3])];
                if (one.count < 2) one.t[one.count] = i;
                one.count++;
            }
        }
        return e;
    }

    /** An edge the remeshing keeps: between two faces, or a sharp one within a face, or one that isn't between two. */
    bool feature(const Edge& e) const {
        if (e.count != 2) return true;
        const Tri &a = t[e.t[0]], &b = t[e.t[1]];
        return a.face != b.face || dot(unit(normal(a)), unit(normal(b))) < SHARP;
    }

    void compact() {
        std::vector<int> to(p.size(), -1);
        std::vector<V3> q;
        std::vector<double> s;
        std::vector<Tri> u;
        for (Tri one : t) {
            if (one.dead) continue;
            for (int& v : one.v) {
                if (to[v] < 0) {
                    to[v] = int(q.size());
                    q.push_back(p[v]);
                    s.push_back(size[v]);
                }
                v = to[v];
            }
            u.push_back(one);
        }
        p.swap(q);
        size.swap(s);
        t.swap(u);
    }
};

/** The closest point of a triangle to a point (Ericson, Real-Time Collision Detection). */
V3 closest(V3 p, V3 a, V3 b, V3 c) {
    V3 ab = b - a, ac = c - a, ap = p - a;
    double d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0 && d2 <= 0) return a;
    V3 bp = p - b;
    double d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) return b;
    double vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) return a + ab * (d1 / (d1 - d3));
    V3 cp = p - c;
    double d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0 && d5 <= d6) return c;
    double vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) return a + ac * (d2 / (d2 - d6));
    double va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)));
    double k = 1 / (va + vb + vc);
    return a + ab * (vb * k) + ac * (vc * k);
}

/** The part's own triangles, by face, in a grid, to put a smoothed vertex back on its face. */
struct Original {
    const Surface& s;
    double cell;
    struct Hash {
        size_t operator()(const std::array<int, 4>& k) const {
            return size_t(k[0]) * 83492791u ^ size_t(k[1]) * 73856093u ^ size_t(k[2]) * 19349663u ^ size_t(k[3]) * 2654435761u;
        }
    };
    std::unordered_map<std::array<int, 4>, std::vector<int>, Hash> grid;
    Original(const Surface& of, double cellSize) : s(of), cell(cellSize) {
        for (int i = 0; i < int(s.t.size()); i++) {
            V3 a = s.p[s.t[i].v[0]], b = s.p[s.t[i].v[1]], c = s.p[s.t[i].v[2]];
            int lo[3] = {at(std::min({a.x, b.x, c.x})), at(std::min({a.y, b.y, c.y})), at(std::min({a.z, b.z, c.z}))};
            int hi[3] = {at(std::max({a.x, b.x, c.x})), at(std::max({a.y, b.y, c.y})), at(std::max({a.z, b.z, c.z}))};
            V3 n = unit(cross(b - a, c - a));
            for (int x = lo[0]; x <= hi[0]; x++)
                for (int y = lo[1]; y <= hi[1]; y++)
                    for (int z = lo[2]; z <= hi[2]; z++) {
                        V3 mid{(x + .5) * cell, (y + .5) * cell, (z + .5) * cell};
                        if (std::fabs(dot(mid - a, n)) <= cell) grid[{s.t[i].face, x, y, z}].push_back(i);
                    }
        }
    }
    int at(double v) const { return int(std::floor(v / cell)); }
    bool project(V3& q, int face) const {
        double best = 1e300;
        V3 found = q;
        int c[3] = {at(q.x), at(q.y), at(q.z)};
        for (int x = c[0] - 1; x <= c[0] + 1; x++)
            for (int y = c[1] - 1; y <= c[1] + 1; y++)
                for (int z = c[2] - 1; z <= c[2] + 1; z++) {
                    auto in = grid.find({face, x, y, z});
                    if (in == grid.end()) continue;
                    for (int i : in->second) {
                        V3 r = closest(q, s.p[s.t[i].v[0]], s.p[s.t[i].v[1]], s.p[s.t[i].v[2]]);
                        double d = dot(r - q, r - q);
                        if (d < best) best = d, found = r;
                    }
                }
        if (best == 1e300) return false;
        q = found;
        return true;
    }
};

/** Vertices closer than a hair made one: each face brings its own. */
void weld(Surface& s, double tolerance) {
    std::unordered_map<uint64_t, std::vector<int>> cells;
    std::vector<int> to(s.p.size());
    std::vector<V3> q;
    auto key = [](int64_t x, int64_t y, int64_t z) {
        return uint64_t(x * 73856093) ^ uint64_t(y * 19349663) ^ uint64_t(z * 83492791);
    };
    double cell = tolerance * 2;
    for (size_t i = 0; i < s.p.size(); i++) {
        V3 a = s.p[i];
        int64_t c[3] = {int64_t(std::floor(a.x / cell)), int64_t(std::floor(a.y / cell)), int64_t(std::floor(a.z / cell))};
        int found = -1;
        for (int x = -1; x <= 1 && found < 0; x++)
            for (int y = -1; y <= 1 && found < 0; y++)
                for (int z = -1; z <= 1 && found < 0; z++) {
                    auto in = cells.find(key(c[0] + x, c[1] + y, c[2] + z));
                    if (in == cells.end()) continue;
                    for (int j : in->second)
                        if (norm(q[j] - a) <= tolerance) {
                            found = j;
                            break;
                        }
                }
        if (found < 0) {
            found = int(q.size());
            q.push_back(a);
            cells[key(c[0], c[1], c[2])].push_back(found);
        }
        to[i] = found;
    }
    s.p.swap(q);
    s.size.assign(s.p.size(), 0);
    for (Tri& one : s.t) {
        for (int& v : one.v) v = to[v];
        if (one.v[0] == one.v[1] || one.v[1] == one.v[2] || one.v[2] == one.v[0]) one.dead = true;
    }
    s.compact();
}

/** The edge length wanted at each vertex: the size asked for, less where a face curves (so many edges to a turn) or was
 * asked to be finer, and never growing faster than `grow` from one vertex to the next. */
void sizes(Surface& s, double h, double smallest, double perTurn, const std::vector<double>& faceSize) {
    s.size.assign(s.p.size(), h);
    for (const Tri& one : s.t)
        if (faceSize[one.face] > 0)
            for (int v : one.v) s.size[v] = std::min(s.size[v], faceSize[one.face]);
    if (perTurn > 0)
        for (auto& [key, e] : s.edges()) {
            if (e.count != 2 || s.feature(e)) continue;
            const Tri &a = s.t[e.t[0]], &b = s.t[e.t[1]];
            V3 na = s.normal(a), nb = s.normal(b);
            double turn = std::acos(std::clamp(dot(unit(na), unit(nb)), -1.0, 1.0));
            if (turn < 0.01) continue;
            int i = int(key >> 32), j = int(key & 0xffffffff);
            double length = norm(s.p[i] - s.p[j]);
            double across = (norm(na) + norm(nb)) / (2 * length);  // the two triangles' mean height over the edge
            double radius = across / turn;
            double want = std::max(smallest, 2 * M_PI * radius / perTurn);
            s.size[i] = std::min(s.size[i], want);
            s.size[j] = std::min(s.size[j], want);
        }
}

void grade(Surface& s, double grow) {
    auto e = s.edges();
    for (int pass = 0; pass < 20; pass++) {
        bool changed = false;
        for (auto& [key, one] : e) {
            int i = int(key >> 32), j = int(key & 0xffffffff);
            double most = grow * norm(s.p[i] - s.p[j]);
            if (s.size[i] > s.size[j] + most) s.size[i] = s.size[j] + most, changed = true;
            if (s.size[j] > s.size[i] + most) s.size[j] = s.size[i] + most, changed = true;
        }
        if (!changed) break;
    }
}

double quality(V3 a, V3 b, V3 c) {  // 1: equilateral; 0: flat
    double l = dot(b - a, b - a) + dot(c - b, c - b) + dot(a - c, a - c);
    return l > 0 ? 2 * std::sqrt(3.0) * norm(cross(b - a, c - a)) / l : 0;
}

void flip(Surface& s) {
    for (int pass = 0; pass < 5; pass++) {
        auto e = s.edges();
        std::vector<char> touched(s.t.size(), 0);
        int done = 0;
        for (auto& [key, one] : e) {
            if (one.count != 2 || touched[one.t[0]] || touched[one.t[1]] || s.feature(one)) continue;
            Tri &a = s.t[one.t[0]], &b = s.t[one.t[1]];
            int i = -1, j = -1, c = -1, d = -1;
            for (int k = 0; k < 3; k++)
                if (edgeKey(a.v[k], a.v[(k + 1) % 3]) == key) i = a.v[k], j = a.v[(k + 1) % 3], c = a.v[(k + 2) % 3];
            for (int v : b.v)
                if (v != i && v != j) d = v;
            if (c == d || d < 0 || e.count(edgeKey(c, d))) continue;
            V3 pi = s.p[i], pj = s.p[j], pc = s.p[c], pd = s.p[d];
            double was = std::min(quality(pi, pj, pc), quality(pj, pi, pd));
            double now = std::min(quality(pi, pd, pc), quality(pd, pj, pc));
            if (now <= was * 1.02) continue;
            V3 n = unit(s.normal(a) + s.normal(b));
            if (dot(unit(cross(pd - pi, pc - pi)), n) < 0.85 || dot(unit(cross(pj - pd, pc - pd)), n) < 0.85) continue;
            touched[one.t[0]] = touched[one.t[1]] = 1;
            a.v[0] = i, a.v[1] = d, a.v[2] = c;
            b.v[0] = d, b.v[1] = j, b.v[2] = c;
            done++;
        }
        if (!done) return;
    }
}

/** Halve the edges longer than wanted, the longest first; true once there are none. */
bool split(Surface& s, int passes) {
    for (int pass = 0; pass < passes; pass++) {
        auto e = s.edges();
        std::vector<std::pair<double, Key>> longs;
        for (auto& [key, one] : e) {
            int i = int(key >> 32), j = int(key & 0xffffffff);
            double ratio = norm(s.p[i] - s.p[j]) / (0.5 * (s.size[i] + s.size[j]));
            if (ratio > 4.0 / 3) longs.push_back({-ratio, key});
        }
        if (longs.empty()) return true;
        std::sort(longs.begin(), longs.end());
        std::vector<char> touched(s.t.size(), 0);
        for (auto& [_, key] : longs) {
            const Edge one = e[key];
            bool free = true;
            for (int k = 0; k < std::min(one.count, 2); k++) free = free && !touched[one.t[k]];
            if (!free || one.count > 2) continue;
            int i = int(key >> 32), j = int(key & 0xffffffff), m = int(s.p.size());
            s.p.push_back((s.p[i] + s.p[j]) * 0.5);
            s.size.push_back(0.5 * (s.size[i] + s.size[j]));
            for (int k = 0; k < one.count; k++) {
                touched[one.t[k]] = 1;
                Tri a = s.t[one.t[k]], b = a;
                for (int& v : a.v)
                    if (v == i) v = m;
                for (int& v : b.v)
                    if (v == j) v = m;
                s.t[one.t[k]] = a;
                s.t.push_back(b);
            }
        }
    }
    return false;
}

struct Around {
    std::vector<int> start, of;
    explicit Around(const Surface& s) : start(s.p.size() + 1, 0) {
        for (const Tri& one : s.t)
            if (!one.dead)
                for (int v : one.v) start[v + 1]++;
        for (size_t i = 1; i < start.size(); i++) start[i] += start[i - 1];
        of.resize(start.back());
        std::vector<int> at(start.begin(), start.end() - 1);
        for (int i = 0; i < int(s.t.size()); i++)
            if (!s.t[i].dead)
                for (int v : s.t[i].v) of[at[v]++] = i;
    }
};

/** What a vertex is on: 0 a face, 1 an edge the remeshing keeps, 2 a corner of them (which never moves). */
std::vector<char> kinds(const Surface& s, const Edges& e) {
    std::vector<std::array<int, 3>> on(s.p.size(), {0, -1, -1});
    for (auto& [key, one] : e) {
        if (!s.feature(one)) continue;
        int i = int(key >> 32), j = int(key & 0xffffffff);
        for (auto [a, b] : {std::pair{i, j}, std::pair{j, i}}) {
            if (on[a][0] < 2) on[a][1 + on[a][0]] = b;
            on[a][0]++;
        }
    }
    std::vector<char> kind(s.p.size(), 0);
    for (size_t i = 0; i < s.p.size(); i++) {
        if (on[i][0] == 0) continue;
        kind[i] = 2;
        if (on[i][0] == 2 && dot(unit(s.p[on[i][1]] - s.p[i]), unit(s.p[i] - s.p[on[i][2]])) > SHARP) kind[i] = 1;
    }
    return kind;
}

/** How far a kept edge's curve may stray as its vertices go, as a share of the size there. */
const double STRAY = 0.02;

void collapse(Surface& s) {
    for (int pass = 0; pass < 6; pass++) {
        std::vector<char> kind;
        std::vector<std::pair<double, Key>> shorts;
        {
            auto e = s.edges();
            kind = kinds(s, e);
            for (auto& [key, one] : e) {
                int i = int(key >> 32), j = int(key & 0xffffffff);
                double ratio = norm(s.p[i] - s.p[j]) / (0.5 * (s.size[i] + s.size[j]));
                if (ratio < 0.8) shorts.push_back({ratio, key});
            }
        }
        std::sort(shorts.begin(), shorts.end());
        // The triangles around each vertex, kept current as vertices go.
        std::vector<std::vector<int>> around(s.p.size());
        for (int i = 0; i < int(s.t.size()); i++)
            for (int v : s.t[i].v) around[v].push_back(i);
        auto between = [&](int i, int j) {
            Edge one;
            for (int n : around[i]) {
                const Tri& t = s.t[n];
                if (t.v[0] != j && t.v[1] != j && t.v[2] != j) continue;
                if (one.count < 2) one.t[one.count] = n;
                one.count++;
            }
            return one;
        };
        std::vector<int> a, b, both;
        auto neighbors = [&](int of, std::vector<int>& into) {
            into.clear();
            for (int n : around[of])
                for (int v : s.t[n].v)
                    if (v != of) into.push_back(v);
            std::sort(into.begin(), into.end());
            into.erase(std::unique(into.begin(), into.end()), into.end());
        };
        std::vector<std::pair<int, V3>> facing;  // how each face faces, around the vertex that goes
        int done = 0;
        for (auto& [_, key] : shorts) {
            int i = int(key >> 32), j = int(key & 0xffffffff);
            const Edge one = between(i, j);
            if (one.count != 2) continue;  // it went already, with another
            if (norm(s.p[i] - s.p[j]) > 0.4 * (s.size[i] + s.size[j])) continue;
            bool kept = s.feature(one);
            for (auto [from, to] : {std::pair{i, j}, std::pair{j, i}}) {  // `from` goes, onto `to`
                if (kind[from] == 2 || (kind[from] == 1 && !kept)) continue;
                neighbors(from, a);
                neighbors(to, b);
                both.clear();  // each one's neighbors: only the two across the edge may be both's
                std::set_intersection(a.begin(), a.end(), b.begin(), b.end(), std::back_inserter(both));
                if (both.size() != 2) continue;
                bool good = true;
                if (kept)  // the curve's vertex goes only if the curve hardly changes without it
                    for (int v : a) {
                        if (v == to || !s.feature(between(from, v))) continue;
                        V3 d = unit(s.p[to] - s.p[v]), off = s.p[from] - s.p[v];
                        if (norm(off - d * dot(off, d)) > STRAY * s.size[from]) good = false;
                    }
                if (!good) continue;
                facing.clear();
                for (int n : around[from]) {
                    auto at = std::find_if(facing.begin(), facing.end(), [&](auto& f) { return f.first == s.t[n].face; });
                    if (at == facing.end()) at = facing.insert(at, {s.t[n].face, V3{}});
                    at->second = at->second + s.normal(s.t[n]);
                }
                // The triangles it leaves behind face as its face does there (not as each did: a sliver's normal says
                // nothing), and are no worse than the ones it had, or good enough.
                double before = 1, after = 1;
                for (int n : around[from]) {
                    const Tri& was = s.t[n];
                    before = std::min(before, quality(s.p[was.v[0]], s.p[was.v[1]], s.p[was.v[2]]));
                    if (was.v[0] == to || was.v[1] == to || was.v[2] == to) continue;
                    Tri now = was;
                    for (int& v : now.v)
                        if (v == from) v = to;
                    V3 face = std::find_if(facing.begin(), facing.end(), [&](auto& f) { return f.first == was.face; })->second;
                    double longest = 0;
                    for (int k = 0; k < 3; k++) longest = std::max(longest, norm(s.p[now.v[k]] - s.p[now.v[(k + 1) % 3]]));
                    good = dot(unit(face), unit(s.normal(now))) > 0.8 && longest < 1.6 * std::max(s.size[to], s.size[from]);
                    if (!good) break;
                    after = std::min(after, quality(s.p[now.v[0]], s.p[now.v[1]], s.p[now.v[2]]));
                }
                if (!good || after <= std::min(0.25, before)) continue;
                for (int n : around[from]) {
                    Tri& t = s.t[n];
                    if (t.v[0] == to || t.v[1] == to || t.v[2] == to) {
                        t.dead = true;
                        for (int v : t.v)
                            if (v != from) around[v].erase(std::find(around[v].begin(), around[v].end(), n));
                    } else {
                        for (int& v : t.v)
                            if (v == from) v = to;
                        around[to].push_back(n);
                    }
                }
                around[from].clear();
                done++;
                break;
            }
        }
        s.compact();
        if (done * 50 < int(shorts.size())) return;
    }
}

void smooth(Surface& s, const Original& original) {
    auto e = s.edges();
    auto kind = kinds(s, e);
    Around around(s);
    for (int pass = 0; pass < 3; pass++)
        for (size_t i = 0; i < s.p.size(); i++) {
            if (kind[i] || around.start[i] == around.start[i + 1]) continue;
            V3 sum;
            double weight = 0, worst = 1;
            for (int n = around.start[i]; n < around.start[i + 1]; n++) {
                const Tri& t = s.t[around.of[n]];
                V3 a = s.p[t.v[0]], b = s.p[t.v[1]], c = s.p[t.v[2]];
                double w = norm(s.normal(t));
                sum = sum + (a + b + c) * (w / 3), weight += w;
                worst = std::min(worst, quality(a, b, c));
            }
            if (weight <= 0) continue;
            V3 q = sum * (1 / weight), was = s.p[i];
            if (!original.project(q, s.t[around.of[around.start[i]]].face)) continue;
            bool good = true;
            for (int n = around.start[i]; good && n < around.start[i + 1]; n++) {
                const Tri& t = s.t[around.of[n]];
                V3 before = unit(s.normal(t));
                s.p[i] = q;
                V3 after = unit(s.normal(t));
                double k = quality(s.p[t.v[0]], s.p[t.v[1]], s.p[t.v[2]]);
                s.p[i] = was;
                good = dot(before, after) > 0.8 && k > std::min(worst, 0.3) * 0.9;
            }
            if (good) s.p[i] = q;
        }
}

struct Result {
    std::vector<double> nodes;      // x, y, z of each node (mm)
    std::vector<int32_t> elements;  // 10 nodes of each, from 0, in CalculiX's order for C3D10
    std::vector<int32_t> boundary;  // of each boundary triangle: its CAD face, element, and side (1 to 4), and 6 nodes
    std::string message;
    bool fallback = false;
} result;

int fill(const Surface& s, const char* switches) {
    tetgenio in, out;
    in.firstnumber = 0;
    in.numberofpoints = int(s.p.size());
    in.pointlist = new REAL[3 * s.p.size()];
    for (size_t i = 0; i < s.p.size(); i++) {
        in.pointlist[3 * i] = s.p[i].x, in.pointlist[3 * i + 1] = s.p[i].y, in.pointlist[3 * i + 2] = s.p[i].z;
    }
    in.numberoffacets = int(s.t.size());
    in.facetlist = new tetgenio::facet[s.t.size()];
    in.facetmarkerlist = new int[s.t.size()];
    for (size_t i = 0; i < s.t.size(); i++) {
        tetgenio::facet& f = in.facetlist[i];
        tetgenio::init(&f);
        f.numberofpolygons = 1;
        f.polygonlist = new tetgenio::polygon[1];
        tetgenio::init(&f.polygonlist[0]);
        f.polygonlist[0].numberofvertices = 3;
        f.polygonlist[0].vertexlist = new int[3]{s.t[i].v[0], s.t[i].v[1], s.t[i].v[2]};
        in.facetmarkerlist[i] = s.t[i].face + 1;
    }
    try {
        tetrahedralize(const_cast<char*>(switches), &in, &out);
    } catch (int code) {
        return code ? code : 1;
    }
    if (out.numberoftetrahedra == 0) return 9;
    result.nodes.assign(out.pointlist, out.pointlist + 3 * out.numberofpoints);
    std::unordered_map<Key, int> mids;
    mids.reserve(size_t(out.numberoftetrahedra) * 2);
    auto mid = [&](int a, int b) {
        auto [at, fresh] = mids.try_emplace(edgeKey(a, b), int(result.nodes.size() / 3));
        if (fresh)
            for (int k = 0; k < 3; k++) result.nodes.push_back((result.nodes[3 * a + k] + result.nodes[3 * b + k]) / 2);
        return at->second;
    };
    std::map<std::array<int, 3>, std::pair<int, int>> sides;  // a boundary triangle's corners: its element and side
    std::map<std::array<int, 3>, int> marks;
    auto sorted = [](int a, int b, int c) {
        std::array<int, 3> k{a, b, c};
        std::sort(k.begin(), k.end());
        return k;
    };
    for (int i = 0; i < out.numberoftrifaces; i++) {
        int* f = out.trifacelist + 3 * i;
        if (out.trifacemarkerlist[i] > 0) marks[sorted(f[0], f[1], f[2])] = out.trifacemarkerlist[i] - 1;
    }
    // CalculiX's sides of a tetrahedron, from its corners 0 to 3: 1-2-3, 1-4-2, 2-4-3, 3-4-1.
    static const int SIDE[4][3] = {{0, 1, 2}, {0, 3, 1}, {1, 3, 2}, {2, 3, 0}};
    for (int i = 0; i < out.numberoftetrahedra; i++) {
        int v[4];
        for (int k = 0; k < 4; k++) v[k] = out.tetrahedronlist[out.numberofcorners * i + k];
        auto at = [&](int n) { return V3{result.nodes[3 * n], result.nodes[3 * n + 1], result.nodes[3 * n + 2]}; };
        if (dot(cross(at(v[1]) - at(v[0]), at(v[2]) - at(v[0])), at(v[3]) - at(v[0])) < 0) std::swap(v[1], v[2]);
        int all[10] = {v[0], v[1], v[2], v[3], mid(v[0], v[1]), mid(v[1], v[2]), mid(v[2], v[0]),
                       mid(v[0], v[3]), mid(v[1], v[3]), mid(v[2], v[3])};
        result.elements.insert(result.elements.end(), all, all + 10);
        for (int k = 0; k < 4; k++) {
            int a = v[SIDE[k][0]], b = v[SIDE[k][1]], c = v[SIDE[k][2]];
            auto mark = marks.find(sorted(a, b, c));
            if (mark == marks.end()) continue;
            // Corners the other way round, so the triangle faces out.
            int one[9] = {mark->second, i, k + 1, a, c, b, mid(a, c), mid(c, b), mid(b, a)};
            result.boundary.insert(result.boundary.end(), one, one + 9);
        }
    }
    return 0;
}

/** How much an element is squeezed or stretched where it is most (its Jacobian's least), over what it would be with
 * straight sides: 1 where they are, and 0 or less where it's folded over. */
double least(const int32_t* e) {
    static const int ENDS[6][2] = {{0, 1}, {1, 2}, {2, 0}, {0, 3}, {1, 3}, {2, 3}};
    auto at = [](int n) { return V3{result.nodes[3 * n], result.nodes[3 * n + 1], result.nodes[3 * n + 2]}; };
    V3 p[10];
    for (int k = 0; k < 10; k++) p[k] = at(e[k]);
    double straight = dot(cross(p[1] - p[0], p[2] - p[0]), p[3] - p[0]), found = 1;
    for (int i = 0; i < 14; i++) {  // its corners, its sides' middles, and where CalculiX works it out
        double l[4] = {0, 0, 0, 0};
        if (i < 4) l[i] = 1;
        else if (i < 10) l[ENDS[i - 4][0]] = l[ENDS[i - 4][1]] = 0.5;
        else for (int k = 0; k < 4; k++) l[k] = k == i - 10 ? 0.5854101966249685 : 0.1381966011250105;
        V3 by[4];  // how the place changes with each corner's share
        for (int k = 0; k < 4; k++) by[k] = p[k] * (4 * l[k] - 1);
        for (int k = 0; k < 6; k++) {
            by[ENDS[k][0]] = by[ENDS[k][0]] + p[4 + k] * (4 * l[ENDS[k][1]]);
            by[ENDS[k][1]] = by[ENDS[k][1]] + p[4 + k] * (4 * l[ENDS[k][0]]);
        }
        found = std::min(found, dot(cross(by[1] - by[0], by[2] - by[0]), by[3] - by[0]) / straight);
    }
    return found;
}

/** Put the middles of the outside's sides on the part's own faces, so elements curve as it does. With straight sides, a
 * rod 16 elements around is a 16-sided bar, 5% less stiff in bending than the rod. */
void curve(const Original& original) {
    std::unordered_map<int, std::array<int, 2>> on;  // each middle: the faces it's on, the same one twice for most
    for (size_t i = 0; i < result.boundary.size(); i += 9)
        for (int k = 6; k < 9; k++) {
            int face = result.boundary[i];
            auto [at, fresh] = on.try_emplace(result.boundary[i + k], std::array<int, 2>{face, face});
            if (!fresh) at->second[1] = face;
        }
    std::unordered_map<int, V3> was;
    for (auto& [node, faces] : on) {
        double* n = &result.nodes[3 * size_t(node)];
        V3 straight{n[0], n[1], n[2]}, q = straight;
        bool found = true;
        // Between two faces: onto one and then the other, which closes in on the edge where they meet.
        for (int pass = 0; found && pass < (faces[0] == faces[1] ? 1 : 12); pass++) found = original.project(q, faces[pass % 2]);
        if (!found || norm(q - straight) < 1e-9) continue;
        was[node] = straight;
        n[0] = q.x, n[1] = q.y, n[2] = q.z;
    }
    // An element that's bent too far has its sides straight again, and so do its neighbors' there, until none is.
    for (bool again = true; again;) {
        again = false;
        for (size_t e = 0; e < result.elements.size(); e += 10) {
            const int32_t* one = &result.elements[e];
            if (std::none_of(one + 4, one + 10, [&](int n) { return was.count(n); }) || least(one) > 0.3) continue;
            for (int k = 4; k < 10; k++) {
                auto back = was.find(one[k]);
                if (back == was.end()) continue;
                double* n = &result.nodes[3 * size_t(one[k])];
                n[0] = back->second.x, n[1] = back->second.y, n[2] = back->second.z;
                was.erase(back);
                again = true;
            }
        }
    }
}

std::string why(int code) {
    switch (code) {
        case 1: return "it ran out of memory: ask for a coarser mesh";
        case 3: return "its surface cuts through itself";
        case 4: return "it has a feature too small to mesh";
        case 5: return "two of its faces are too close together";
        default: return "TetGen stopped (" + std::to_string(code) + ")";
    }
}

}  // namespace

extern "C" {

/** Mesh a part: 0 once it's done, or 1, and yy_message says why not. Sizes in mm; faceSizes: 0 where a face has none. */
int yy_mesh(const float* positions, int vertices, const uint32_t* triangles, int count, const int32_t* faces,
            const double* faceSizes, int faceCount, double h, double smallest, double perTurn) {
    result = Result{};
    Surface s;
    V3 lo{1e300, 1e300, 1e300}, hi{-1e300, -1e300, -1e300};
    for (int i = 0; i < vertices; i++) {
        V3 a{positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]};
        lo = {std::min(lo.x, a.x), std::min(lo.y, a.y), std::min(lo.z, a.z)};
        hi = {std::max(hi.x, a.x), std::max(hi.y, a.y), std::max(hi.z, a.z)};
        s.p.push_back(a);
    }
    s.size.assign(s.p.size(), h);
    for (int i = 0; i < count; i++)
        s.t.push_back({{int(triangles[3 * i]), int(triangles[3 * i + 1]), int(triangles[3 * i + 2])}, faces[i]});
    double across = norm(hi - lo);
    weld(s, across * 2e-6);
    int open = 0;
    for (auto& [_, one] : s.edges()) open += one.count != 2;
    if (open) {
        result.message = "Its surface isn't closed (" + std::to_string(open) +
                         " open edges), so it has no inside to mesh. Export the part from SolidWorks as STEP, and use that.";
        return 1;
    }
    std::vector<double> faceSize(faceSizes, faceSizes + faceCount);
    sizes(s, h, smallest, perTurn, faceSize);
    grade(s, 0.4);
    const Surface own = s;
    double typical = 0;
    for (double one : own.size) typical += one / double(own.size.size());
    Original original(own, std::max(typical, across / 200));
    for (int round = 0; round < 5; round++) {
        // CAD's triangles are long and thin: flipped as they're split, there are far fewer to collapse again.
        for (int pass = 0; pass < 12 && !split(s, round ? 12 : 2); pass++) flip(s);
        if (round == 0) grade(s, 0.4);
        collapse(s);
        flip(s);
        smooth(s, original);
    }
    s.compact();
    char switches[64];
    std::snprintf(switches, sizeof switches, "pYq1.4/12a%.10fQ", h * h * h / 5);
    int code = fill(s, switches);
    if (code) {
        std::snprintf(switches, sizeof switches, "pq1.6/8a%.10fQ", h * h * h / 5);
        int again = fill(own, switches);
        if (again) {
            result.message = "The part can't be meshed: " + why(code) + ". Try another size, or a STEP file of it.";
            return 1;
        }
        result.fallback = true;
    }
    curve(original);
    return 0;
}

const char* yy_message() { return result.message.c_str(); }
int yy_fallback() { return result.fallback; }
const double* yy_nodes() { return result.nodes.data(); }
int yy_node_count() { return int(result.nodes.size() / 3); }
const int32_t* yy_elements() { return result.elements.data(); }
int yy_element_count() { return int(result.elements.size() / 10); }
const int32_t* yy_boundary() { return result.boundary.data(); }
int yy_boundary_count() { return int(result.boundary.size() / 9); }

}
