// Defeaturing: taking faces off a part, and closing it over them, before it's meshed. A hole, a pocket, or a boss is cut
// off where its rims are, and each rim filled in flat; a fillet or a chamfer between flat faces goes as they're carried on
// to where they meet. Faces too small to matter go the same ways, or are joined to the face beside them, so the mesh needn't
// follow the edge between.
#pragma once

#include <map>
#include <numeric>
#include <set>

#include "sizing.h"
#include "surface.h"

namespace {

int pieces(const Surface& s) {
    std::vector<int> up(s.p.size());
    std::iota(up.begin(), up.end(), 0);
    auto top = [&](int i) {
        while (up[i] != i) i = up[i] = up[up[i]];
        return i;
    };
    std::vector<char> used(s.p.size(), 0);
    for (const Tri& one : s.t)
        for (int k = 0; k < 3; k++) used[one.v[k]] = 1, up[top(one.v[k])] = top(one.v[0]);
    int found = 0;
    for (int i = 0; i < int(up.size()); i++) found += used[i] && top(i) == i;
    return found;
}

bool closed(const Surface& s) {
    for (auto& [_, one] : s.edges())
        if (one.count != 2) return false;
    return true;
}

double volumeOf(const Surface& s) {
    double sum = 0;
    for (const Tri& one : s.t) sum += dot(s.p[one.v[0]], cross(s.p[one.v[1]], s.p[one.v[2]])) / 6;
    return sum;
}

/** A flat loop's inside, as triangles, by cutting its ears off; false if it's further from flat than `bend` of its width,
 * or crosses itself. */
bool fillLoop(const Surface& s, const std::vector<int>& loop, double bend, std::vector<std::array<int, 3>>& into) {
    V3 normal, middle;
    for (size_t i = 0; i < loop.size(); i++) {
        V3 a = s.p[loop[i]], b = s.p[loop[(i + 1) % loop.size()]];
        normal = normal + cross(a, b);
        middle = middle + a * (1.0 / double(loop.size()));
    }
    double wide = std::sqrt(norm(normal) / 2);
    normal = unit(normal);
    double reach = 0;
    for (int v : loop) {
        reach = std::max(reach, norm(s.p[v] - middle));
        if (std::fabs(dot(s.p[v] - middle, normal)) > bend * wide) return false;
    }
    if (wide < 0.05 * reach) return false;
    V3 x = unit(std::fabs(normal.x) < 0.9 ? cross(normal, V3{1, 0, 0}) : cross(normal, V3{0, 1, 0})), y = cross(normal, x);
    auto turn = [&](int a, int b, int c) {
        V3 p = s.p[b] - s.p[a], q = s.p[c] - s.p[a];
        return dot(p, x) * dot(q, y) - dot(p, y) * dot(q, x);
    };
    std::vector<int> left = loop;
    while (left.size() > 3) {
        int best = -1;
        double most = 0;
        for (int i = 0; i < int(left.size()); i++) {
            int a = left[(i + left.size() - 1) % left.size()], b = left[i], c = left[(i + 1) % left.size()];
            double area = turn(a, b, c);
            V3 pa = s.p[a], pb = s.p[b], pc = s.p[c];
            double sides = dot(pb - pa, pb - pa) + dot(pc - pb, pc - pb) + dot(pa - pc, pa - pc);
            if (area <= 0 || area / sides <= most) continue;
            bool empty = true;
            for (int v : left)
                if (v != a && v != b && v != c && turn(a, b, v) >= 0 && turn(b, c, v) >= 0 && turn(c, a, v) >= 0) empty = false;
            if (empty) best = i, most = area / sides;
        }
        if (best < 0) return false;
        int n = int(left.size());
        into.push_back({left[(best + n - 1) % n], left[best], left[(best + 1) % n]});
        left.erase(left.begin() + best);
    }
    if (turn(left[0], left[1], left[2]) <= 0) return false;
    into.push_back({left[0], left[1], left[2]});
    return true;
}

/** Cut the faces off at their rims, and fill each rim in: a hole, a pocket, a boss. */
bool cutOff(Surface& s, const std::set<int>& gone) {
    std::unordered_map<int, std::pair<int, int>> next;  // around each rim, the way a cap goes: the next vertex, and the face beside
    for (auto& [key, e] : s.edges()) {
        if (e.count != 2) return false;
        bool a = gone.count(s.t[e.t[0]].face), b = gone.count(s.t[e.t[1]].face);
        if (a == b) continue;
        const Tri& stays = s.t[e.t[a ? 1 : 0]];
        for (int k = 0; k < 3; k++)
            if (edgeKey(stays.v[k], stays.v[(k + 1) % 3]) == key &&
                !next.try_emplace(stays.v[(k + 1) % 3], std::pair{stays.v[k], stays.face}).second)
                return false;  // two rims touch
    }
    if (next.empty()) return false;
    Surface made = s;
    std::erase_if(made.t, [&](const Tri& one) { return gone.count(one.face); });
    while (!next.empty()) {
        std::vector<int> loop;
        std::map<int, double> beside;
        for (int at = next.begin()->first; next.count(at);) {
            auto [to, face] = next[at];
            beside[face] += norm(s.p[to] - s.p[at]);
            next.erase(at);
            loop.push_back(at);
            at = to;
        }
        std::vector<std::array<int, 3>> cap;
        // On one face, it can bend a little, as a hole's rim in a big cylinder does; between several, it's a fillet's.
        if (loop.size() < 3 || !fillLoop(s, loop, beside.size() > 1 ? 1e-3 : 0.06, cap)) return false;
        int face = std::max_element(beside.begin(), beside.end(), [](auto& a, auto& b) { return a.second < b.second; })->first;
        for (auto& one : cap) made.t.push_back({{one[0], one[1], one[2]}, face});
    }
    // A ring cut off all the way around (a boss's fillet) leaves the part in two: that isn't closing over it.
    if (pieces(made) > pieces(s) || !closed(made)) return false;
    made.compact();
    s = std::move(made);
    return true;
}

struct Plane {
    V3 n;
    double d;
};

/** Carry the flat faces beside on to where they meet: a fillet, or a chamfer. */
bool carryOn(Surface& s, const std::set<int>& gone, double across) {
    std::map<int, Plane> flat;  // the faces that stay, where they're flat
    {
        std::map<int, V3> sums;
        std::map<int, bool> bent;
        for (const Tri& one : s.t) sums[one.face] = sums[one.face] + s.normal(one);
        for (const Tri& one : s.t) {
            V3 n = s.normal(one);
            if (norm(n) > 1e-10 * across * across && dot(unit(n), unit(sums[one.face])) < 0.9999) bent[one.face] = true;
        }
        for (const Tri& one : s.t)
            if (!gone.count(one.face) && !bent.count(one.face))
                flat[one.face] = {unit(sums[one.face]), dot(unit(sums[one.face]), s.p[one.v[0]])};
    }
    std::map<int, std::map<int, double>> beside;
    for (auto& [key, e] : s.edges()) {
        if (e.count != 2) return false;
        int a = s.t[e.t[0]].face, b = s.t[e.t[1]].face;
        if (a == b) continue;
        double length = norm(s.p[key >> 32] - s.p[key & 0xffffffff]);
        beside[a][b] += length, beside[b][a] += length;
    }
    // The two each is between: the ones it has most edge with.
    std::map<int, std::set<int>> between;
    for (int face : gone) {
        std::vector<std::pair<double, int>> ranked;
        for (auto [other, length] : beside[face])
            if (!gone.count(other)) ranked.push_back({-length, other});
        std::sort(ranked.begin(), ranked.end());
        for (auto& [_, other] : ranked) {
            if (between[face].size() == 2) break;
            if (!flat.count(other)) return false;
            bool same = false;
            for (int had : between[face]) same = same || std::fabs(dot(flat[had].n, flat[other].n)) > 0.999;
            if (!same) between[face].insert(other);
        }
    }
    auto known = between;
    for (int face : gone)  // the corner where fillets meet touches only them
        if (known[face].size() < 2)
            for (auto& [other, _] : beside[face])
                if (gone.count(other)) between[face].insert(known[other].begin(), known[other].end());
    std::map<int, std::set<int>> on;  // the planes each vertex goes to
    for (const Tri& one : s.t)
        if (gone.count(one.face))
            for (int v : one.v) on[v].insert(between[one.face].begin(), between[one.face].end());
    for (const Tri& one : s.t)
        if (!gone.count(one.face))
            for (int v : one.v)
                if (on.count(v)) {
                    if (!flat.count(one.face)) return false;
                    on[v].insert(one.face);
                }
    Surface made = s;
    for (auto& [v, planes] : on) {
        if (planes.size() < 2) return false;
        std::vector<Plane> square;
        for (int face : planes) {
            Plane left = flat[face];
            for (const Plane& had : square) {
                double along = dot(left.n, had.n);
                left = {left.n - had.n * along, left.d - had.d * along};
            }
            double size = norm(left.n);
            if (size > 0.02) square.push_back({left.n * (1 / size), left.d / size});
        }
        V3 to = s.p[v];
        for (const Plane& one : square) to = to + one.n * (one.d - dot(one.n, s.p[v]));
        for (int face : planes)
            if (std::fabs(dot(flat[face].n, to) - flat[face].d) > 1e-4 * across) return false;
        made.p[v] = to;
    }
    std::vector<Tri> stays;
    for (const Tri& one : made.t) {
        if (gone.count(one.face)) continue;
        if (dot(made.normal(one), flat.count(one.face) ? flat[one.face].n : unit(s.normal(one))) < -1e-9 * across * across)
            return false;  // it turned over: the faces don't meet that way
        stays.push_back(one);
    }
    made.t = std::move(stays);
    weld(made, across * 1e-5);
    // The two sides of what's gone needn't have had their vertices at the same places: each is put on the other.
    for (int pass = 0; pass < 200; pass++) {
        std::vector<std::pair<int, int>> open;
        std::set<int> ends;
        for (auto& [key, e] : made.edges())
            if (e.count == 1) {
                open.push_back({int(key >> 32), int(key & 0xffffffff)});
                ends.insert({int(key >> 32), int(key & 0xffffffff)});
            }
        if (open.empty()) break;
        bool cut = false;
        for (auto [a, b] : open) {
            V3 way = made.p[b] - made.p[a];
            double length = norm(way);
            for (int v : ends) {
                if (v == a || v == b) continue;
                V3 off = made.p[v] - made.p[a];
                double along = dot(off, way) / length;
                if (along <= 1e-5 * across || along >= length - 1e-5 * across) continue;
                if (norm(off - way * (along / length)) > 2e-5 * across) continue;
                for (size_t i = 0; i < made.t.size(); i++) {
                    int k = 0;
                    while (k < 3 && edgeKey(made.t[i].v[k], made.t[i].v[(k + 1) % 3]) != edgeKey(a, b)) k++;
                    if (k == 3) continue;
                    Tri half = made.t[i];
                    made.t[i].v[(k + 1) % 3] = v;
                    half.v[k] = v;
                    made.t.push_back(half);
                    cut = true;
                    break;
                }
                break;
            }
        }
        if (!cut) return false;
    }
    if (made.t.empty() || !closed(made) || pieces(made) > pieces(s)) return false;
    made.compact();
    s = std::move(made);
    return true;
}

/** Faces in groups that touch. */
std::vector<std::set<int>> groups(const Surface& s, std::set<int> faces) {
    std::map<int, std::set<int>> beside;
    for (auto& [_, e] : s.edges())
        if (e.count == 2) {
            int a = s.t[e.t[0]].face, b = s.t[e.t[1]].face;
            if (a != b && faces.count(a) && faces.count(b)) beside[a].insert(b), beside[b].insert(a);
        }
    std::vector<std::set<int>> found;
    while (!faces.empty()) {
        std::vector<int> stack{*faces.begin()};
        faces.erase(faces.begin());
        std::set<int> group;
        while (!stack.empty()) {
            int one = stack.back();
            stack.pop_back();
            group.insert(one);
            for (int other : beside[one])
                if (faces.erase(other)) stack.push_back(other);
        }
        found.push_back(group);
    }
    return found;
}

/** Take the faces off that were asked for, and then the ones too small. `became`: 0 where a face is as it was, 1 where
 * it's gone, 2 where it's joined to another. The faces that were asked for and couldn't go come back. */
std::vector<int> defeature(Surface& s, const std::vector<Wanted>& faces, double tolerance, double across,
                           std::vector<int32_t>& became) {
    std::set<int> asked, small;
    std::vector<int> stuck;
    for (int i = 0; i < int(faces.size()); i++)
        if (faces[i].suppress > 0) asked.insert(i);
    auto take = [&](const std::set<int>& group) {
        double volume = volumeOf(s);
        Surface made = s;
        if (!carryOn(made, group, across) && !cutOff(made, group)) return false;
        // One of a block's own sides comes back as it was: there's nothing to take off.
        if (volumeOf(made) <= 0 || std::fabs(volumeOf(made) - volume) < 1e-9 * volume) return false;
        s = std::move(made);
        for (int face : group) became[face] = 1;
        return true;
    };
    for (auto& group : groups(s, asked))
        if (!take(group)) {
            // Together they can't, but one by one some may: two fillets that share an edge.
            for (int face : group)
                if (!take({face})) stuck.push_back(face);
        }
    if (!stuck.empty() || tolerance <= 0) return stuck;
    std::vector<double> area(faces.size(), 0), rim(faces.size(), 0);
    for (const Tri& one : s.t) area[one.face] += norm(s.normal(one)) / 2;
    for (auto& [key, e] : s.edges())
        if (e.count == 2 && s.t[e.t[0]].face != s.t[e.t[1]].face)
            for (int t : e.t) rim[s.t[t].face] += norm(s.p[key >> 32] - s.p[key & 0xffffffff]);
    for (int i = 0; i < int(faces.size()); i++) {
        if (faces[i].keep > 0 || area[i] <= 0 || rim[i] <= 0) continue;
        bool narrow = 2 * area[i] / rim[i] < tolerance;  // a strip's width; a disc's radius
        if (narrow || (faces[i].across > 0 && faces[i].across < tolerance)) small.insert(i);
    }
    for (auto& group : groups(s, small)) {
        if (take(group)) continue;
        for (int face : group) {
            if (group.size() > 1 && take({face})) continue;
            std::map<int, double> beside;
            for (auto& [key, e] : s.edges()) {
                if (e.count != 2) continue;
                int a = s.t[e.t[0]].face, b = s.t[e.t[1]].face;
                if (a != b && (a == face || b == face)) beside[a == face ? b : a] += norm(s.p[key >> 32] - s.p[key & 0xffffffff]);
            }
            if (beside.empty()) continue;
            int with = std::max_element(beside.begin(), beside.end(), [](auto& a, auto& b) { return a.second < b.second; })->first;
            for (Tri& one : s.t)
                if (one.face == face) one.face = with;
            became[face] = 2;
        }
    }
    return stuck;
}

}  // namespace
