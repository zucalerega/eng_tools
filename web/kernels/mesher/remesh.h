// Remeshing a surface in place: CAD's triangles, long and thin, made even ones of the sizes wanted (Botsch and Kobbelt's
// split, collapse, flip, and smooth), never across an edge between two faces.
#pragma once

#include "surface.h"

namespace {

/** No vertex's size more than `grow` times the way there over the next one's. */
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

/** An edge flipped where that makes the worse of its two triangles better. One with two sides along the same curve is no
 * good, however even: curved as the part is, its corner between them is flat. */
void flip(Surface& s) {
    auto shape = [&](const Edges& e, const std::vector<char>& kind, int a, int b, int c) {
        const int v[3] = {a, b, c};
        bool along[3];  // whether each side's on a kept edge
        for (int k = 0; k < 3; k++) {
            auto at = kind[v[k]] && kind[v[(k + 1) % 3]] ? e.find(edgeKey(v[k], v[(k + 1) % 3])) : e.end();
            along[k] = at != e.end() && s.feature(at->second);
        }
        bool flat = false;
        for (int k = 0; k < 3; k++) flat = flat || (kind[v[k]] == 1 && along[k] && along[(k + 2) % 3]);
        return quality(s.p[a], s.p[b], s.p[c]) * (flat ? 0.2 : 1);
    };
    for (int pass = 0; pass < 5; pass++) {
        auto e = s.edges();
        const auto kind = kinds(s, e);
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
            double was = std::min(shape(e, kind, i, j, c), shape(e, kind, j, i, d));
            double now = std::min(shape(e, kind, i, d, c), shape(e, kind, d, j, c));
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

/** CAD's flat triangles, three points along a line, gone: each one's long side is flipped to its middle point, as a flat
 * triangle faces no way at all, so nothing after this could tell what's beside it. They take no room, so the surface is
 * as it was. */
void unflatten(Surface& s, double most) {
    auto flat = [&](const Tri& t) {
        double longest = 0;
        for (int k = 0; k < 3; k++) longest = std::max(longest, norm(s.p[t.v[k]] - s.p[t.v[(k + 1) % 3]]));
        return std::pair{norm(s.normal(t)) <= most * longest, longest};
    };
    for (int pass = 0; pass < 100; pass++) {
        auto e = s.edges();
        std::vector<char> touched(s.t.size(), 0);
        int done = 0;
        for (int n = 0; n < int(s.t.size()); n++) {
            auto [is, long1] = flat(s.t[n]);
            if (!is || touched[n] || s.t[n].dead) continue;
            int k = 0;
            while (norm(s.p[s.t[n].v[k]] - s.p[s.t[n].v[(k + 1) % 3]]) < long1) k++;
            const int i = s.t[n].v[k], j = s.t[n].v[(k + 1) % 3], c = s.t[n].v[(k + 2) % 3];
            const Edge& one = e[edgeKey(i, j)];
            if (one.count != 2) continue;
            const int other = one.t[0] == n ? one.t[1] : one.t[0];
            if (touched[other]) continue;
            int d = -1;
            for (int v : s.t[other].v)
                if (v != i && v != j) d = v;
            if (d < 0) continue;
            Tri a = s.t[other], b = a;  // on the other one's face, as a flat one's has nothing of it
            if (d == c) {
                s.t[n].dead = s.t[other].dead = true;  // the same three points, back to back
            } else {
                if (e.count(edgeKey(c, d))) continue;
                a.v[0] = i, a.v[1] = d, a.v[2] = c;
                b.v[0] = d, b.v[1] = j, b.v[2] = c;
                // Two flat ones side by side: only where what's left of them is shorter, so it comes to an end.
                auto [too, long2] = flat(s.t[other]);
                if (too && flat(a).second + flat(b).second >= (long1 + long2) * (1 - 1e-9)) continue;
                s.t[n] = a, s.t[other] = b;
                e[edgeKey(c, d)].count = 2;
            }
            touched[n] = touched[other] = 1;
            done++;
        }
        if (!done) break;
    }
    s.compact();
}

/** The size halfway along an edge: it grows from the smaller end, to no more than the larger's. */
double halfway(const Surface& s, int i, int j, double grow) {
    double least = std::min(s.size[i], s.size[j]), most = std::max(s.size[i], s.size[j]);
    return std::min(most, least + grow * 0.5 * norm(s.p[i] - s.p[j]));
}

/** Halve the edges longer than wanted, the longest first; true once there are none. `sized` is the size at the middle of
 * an edge, as it's halved. */
template <class Sized>
bool split(Surface& s, int passes, const Sized& sized) {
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
            V3 middle = (s.p[i] + s.p[j]) * 0.5;
            double size = sized(i, j, one, middle);
            s.p.push_back(middle);
            s.size.push_back(size);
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

/** How far a kept edge's curve may stray as its vertices go, as a share of the size there: as far as so many straight
 * pieces to a turn do, and a little more, as no curve is an even number of them. Any less, and a small hole's edge stays
 * finer than its faces, with a ring of slivers around it. */
double strays(double perTurn) { return 1.25 * M_PI / (4 * (perTurn > 0 ? perTurn : 8)); }

void collapse(Surface& s, double stray) {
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
                        if (norm(off - d * dot(off, d)) > stray * s.size[from]) good = false;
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

}  // namespace
