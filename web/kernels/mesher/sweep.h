// Sweeping: a part whose section is the same all along one way, meshed by meshing that section and drawing it along in
// layers. Its elements are hexahedra (C3D20R) and wedges (C3D15), which take far fewer nodes than tetrahedra to say the
// same thing.
#pragma once

#include <optional>
#include <string>
#include <map>
#include <set>

#include "remesh.h"
#include "sizing.h"
#include "surface.h"

namespace {

struct Result {
    std::vector<double> nodes;      // x, y, z of each node (mm)
    std::vector<int32_t> elements;  // each one's nodes, from 0, in CalculiX's order: 10 for C3D10, 15 for C3D15, 20 for C3D20R
    std::vector<int32_t> starts;    // where each one's begin in `elements`, and where the last one's end
    std::vector<int32_t> boundary;  // of each outside side: its CAD face, its element, and its corners and then middles, -1 to fill
    std::vector<int32_t> became;    // of each CAD face: 0 as it was, 1 taken off, 2 joined to another
    std::string message;
    bool fallback = false;
    bool swept = false;
} result;

const int SIDE = 10;  // numbers to an outside side

struct Way {
    V3 along;  // from the source, through the part
    double height;
    int source, target;
};

/** The way a part can be swept, starting from `source` if that's given (or else the way that takes the fewest layers). */
std::optional<Way> sweepable(const Surface& s, double across, int source) {
    std::map<int, V3> sums;
    std::map<int, double> areas;
    for (const Tri& one : s.t) sums[one.face] = sums[one.face] + s.normal(one), areas[one.face] += norm(s.normal(one)) / 2;
    std::optional<Way> best;
    auto edges = s.edges();
    for (auto& [face, sum] : sums) {
        if (source >= 0 && face != source) continue;
        if (norm(sum) / 2 < areas[face] * 0.99999) continue;  // it isn't flat
        V3 out = unit(sum), along = out * -1;
        double level = 0;
        for (const Tri& one : s.t)
            if (one.face == face) level = dot(s.p[one.v[0]], along);
        double height = -1;
        int target = -1;
        bool good = true;
        std::map<int, double> walls;
        for (const Tri& one : s.t) {
            if (one.face == face) continue;
            V3 n = s.normal(one);
            double area = norm(n) / 2;
            if (area < 1e-9 * across * across) continue;
            double turn = dot(unit(n), along), far = dot(s.p[one.v[0]], along) - level;
            if (turn > 0.9999) {
                if (target < 0) target = one.face, height = far;
                good = one.face == target && std::fabs(far - height) < 1e-5 * across;
            } else if (std::fabs(turn) < 2e-3)
                walls[one.face] += area;
            else
                good = false;
            if (!good) break;
        }
        if (!good || target < 0 || height <= 0 || std::fabs(areas[face] / areas[target] - 1) > 1e-3) continue;
        // Each wall goes all the way along: as big as its edge with the source, times the height.
        for (auto& [key, e] : edges) {
            int a = s.t[e.t[0]].face, b = s.t[e.t[1]].face;
            if ((a == face) == (b == face)) continue;
            walls[a == face ? b : a] -= height * norm(s.p[key >> 32] - s.p[key & 0xffffffff]);
        }
        for (auto& [_, left] : walls) good = good && std::fabs(left) < 1e-3 * across * height;
        if (good && (!best || height < best->height)) best = Way{along, height, face, target};
    }
    return best;
}

/** A section: its corners, and its triangles and quadrilaterals (the last -1 for a triangle), each the way round that
 * faces out of the source. */
struct Section {
    std::vector<V3> p;
    std::vector<std::array<int, 4>> cells;
    std::unordered_map<Key, int> rim;  // its edge, and the wall each is on
    static int corners(const std::array<int, 4>& c) { return c[3] < 0 ? 3 : 4; }
};

/** How square a cell's corners are (or how even, for a triangle's): 1 the best, 0 flat, and less where it's folded. */
double shapeOf(const Section& f, const std::array<int, 4>& c, V3 out) {
    int n = Section::corners(c);
    double worst = 1;
    for (int k = 0; k < n; k++) {
        V3 a = unit(f.p[c[(k + 1) % n]] - f.p[c[k]]), b = unit(f.p[c[(k + n - 1) % n]] - f.p[c[k]]);
        worst = std::min(worst, dot(cross(a, b), out) / (n == 3 ? 0.8660254037844386 : 1));
    }
    return worst;
}

/** Pairs of triangles made one quadrilateral, the squarest first, where that's no worse than they were. */
void pair(Section& f, V3 out) {
    std::unordered_map<Key, std::array<int, 2>> edges;
    for (int i = 0; i < int(f.cells.size()); i++)
        for (int k = 0; k < 3; k++) {
            auto [at, fresh] = edges.try_emplace(edgeKey(f.cells[i][k], f.cells[i][(k + 1) % 3]), std::array<int, 2>{i, -1});
            if (!fresh) at->second[1] = i;
        }
    struct Pair {
        double good;
        Key key;
        int a, b;
        std::array<int, 4> made;
    };
    std::vector<Pair> pairs;
    for (auto& [key, two] : edges) {
        if (two[1] < 0) continue;
        const auto &a = f.cells[two[0]], &b = f.cells[two[1]];
        int k = 0, other = -1;
        while (edgeKey(a[k], a[(k + 1) % 3]) != key) k++;
        for (int j = 0; j < 3; j++)
            if (b[j] != a[k] && b[j] != a[(k + 1) % 3]) other = b[j];
        std::array<int, 4> made{a[k], other, a[(k + 1) % 3], a[(k + 2) % 3]};
        double good = shapeOf(f, made, out);
        for (int c = 0; c < 4; c++) {  // two sides along the same wall: flat between them, once they're curved
            auto in = f.rim.find(edgeKey(made[(c + 3) % 4], made[c])), next = f.rim.find(edgeKey(made[c], made[(c + 1) % 4]));
            if (in != f.rim.end() && next != f.rim.end() && in->second == next->second) good = 0;
        }
        if (good > 0.55) pairs.push_back({good, key, two[0], two[1], made});
    }
    std::sort(pairs.begin(), pairs.end(), [](auto& a, auto& b) { return a.good != b.good ? a.good > b.good : a.key < b.key; });
    std::vector<char> used(f.cells.size(), 0);
    std::vector<std::array<int, 4>> cells;
    for (auto& one : pairs)
        if (!used[one.a] && !used[one.b]) used[one.a] = used[one.b] = 1, cells.push_back(one.made);
    for (size_t i = 0; i < f.cells.size(); i++)
        if (!used[i]) cells.push_back(f.cells[i]);
    f.cells.swap(cells);
}

/** Its corners evened out, each to the middle of the ones beside it, where that makes no cell worse. */
void even(Section& f, V3 out) {
    std::vector<std::set<int>> beside(f.p.size());
    std::vector<std::vector<int>> around(f.p.size());
    std::vector<char> held(f.p.size(), 0);
    for (auto& [key, _] : f.rim) held[key >> 32] = held[key & 0xffffffff] = 1;
    for (int i = 0; i < int(f.cells.size()); i++) {
        int n = Section::corners(f.cells[i]);
        for (int k = 0; k < n; k++) {
            around[f.cells[i][k]].push_back(i);
            beside[f.cells[i][k]].insert(f.cells[i][(k + 1) % n]);
            beside[f.cells[i][(k + 1) % n]].insert(f.cells[i][k]);
        }
    }
    for (int pass = 0; pass < 10; pass++)
        for (size_t i = 0; i < f.p.size(); i++) {
            if (held[i] || beside[i].empty()) continue;
            auto worst = [&] {
                double found = 1;
                for (int c : around[i]) found = std::min(found, shapeOf(f, f.cells[c], out));
                return found;
            };
            V3 was = f.p[i], sum;
            double before = worst();
            for (int n : beside[i]) sum = sum + f.p[n];
            f.p[i] = sum * (1 / double(beside[i].size()));
            if (worst() < std::min(before, 0.6)) f.p[i] = was;
        }
}

/** Sweep the part, its surface remeshed as `s`: false if its section can't be made into cells that aren't folded. */
bool sweep(const Surface& s, const Original& original, const Way& way, const Options& o) {
    V3 out = way.along * -1;
    Section f;
    std::vector<int> to(s.p.size(), -1);
    double level = 0;
    for (const Tri& one : s.t) {
        if (one.face != way.source) continue;
        std::array<int, 4> cell{-1, -1, -1, -1};
        for (int k = 0; k < 3; k++) {
            int& at = to[one.v[k]];
            if (at < 0) at = int(f.p.size()), f.p.push_back(s.p[one.v[k]]);
            cell[k] = at;
        }
        level = dot(s.p[one.v[0]], out);
        f.cells.push_back(cell);
    }
    for (auto& [key, e] : s.edges()) {
        if (e.count != 2) return false;
        int a = s.t[e.t[0]].face, b = s.t[e.t[1]].face;
        if ((a == way.source) != (b == way.source))
            f.rim[edgeKey(to[key >> 32], to[key & 0xffffffff])] = a == way.source ? b : a;
    }
    auto middle = [&](int a, int b) {  // on the wall the edge is on, if it is
        V3 q = (f.p[a] + f.p[b]) * 0.5;
        auto on = f.rim.find(edgeKey(a, b));
        if (on != f.rim.end()) original.project(q, on->second);
        return q + out * (level - dot(q, out));
    };
    if (o.fan != 1) pair(f, out);
    if (o.fan == 2) {  // each quadrilateral made four, and each triangle three
        Section half;
        half.p = f.p;
        std::unordered_map<Key, int> mids;
        for (auto& cell : f.cells) {
            int n = Section::corners(cell), m[4], c = int(half.p.size());
            V3 sum;
            for (int k = 0; k < n; k++) sum = sum + f.p[cell[k]];
            half.p.push_back(sum * (1.0 / n));
            for (int k = 0; k < n; k++) {
                int a = cell[k], b = cell[(k + 1) % n];
                auto [at, fresh] = mids.try_emplace(edgeKey(a, b), int(half.p.size()));
                if (fresh) half.p.push_back(middle(a, b));
                m[k] = at->second;
                auto on = f.rim.find(edgeKey(a, b));
                if (on != f.rim.end()) half.rim[edgeKey(a, m[k])] = half.rim[edgeKey(m[k], b)] = on->second;
            }
            for (int k = 0; k < n; k++) half.cells.push_back({cell[k], m[k], c, m[(k + n - 1) % n]});
        }
        f = std::move(half);
    }
    even(f, out);
    for (auto& cell : f.cells)
        if (shapeOf(f, cell, out) < 0.02) return false;
    // Corners, and then the middles of edges.
    int corners = int(f.p.size());
    std::unordered_map<Key, int> mids;
    std::vector<V3> flat = f.p;
    for (auto& cell : f.cells)
        for (int k = 0, n = Section::corners(cell); k < n; k++) {
            int a = cell[k], b = cell[(k + 1) % n];
            if (mids.try_emplace(edgeKey(a, b), int(flat.size())).second) flat.push_back(middle(a, b));
        }
    auto mid = [&](int a, int b) { return mids.at(edgeKey(a, b)); };
    for (auto& cell : f.cells) {  // one bent too far by its curved edge has it straight
        int n = Section::corners(cell);
        for (int k = 0; k < n; k++) {
            int c = cell[k], b = cell[(k + 1) % n], a = cell[(k + n - 1) % n];
            V3 e = flat[mid(c, b)] * 4 - flat[c] * 3 - flat[b], g = flat[mid(c, a)] * 4 - flat[c] * 3 - flat[a];
            if (dot(cross(e, g), out) > 0.3 * dot(cross(flat[b] - flat[c], flat[a] - flat[c]), out)) continue;
            flat[mid(c, b)] = (flat[c] + flat[b]) * 0.5;
            flat[mid(c, a)] = (flat[c] + flat[a]) * 0.5;
        }
    }
    // As deep as the size, but no more than a few times as deep as they're wide.
    double wide = 0;
    for (auto& [key, _] : mids) wide += norm(f.p[key >> 32] - f.p[key & 0xffffffff]) / double(mids.size());
    double deep = std::min(o.size, 3 * wide);
    int layers = o.divisions > 0 ? int(o.divisions)
                                 : std::max({2, int(std::lround(way.height / deep)), int(std::lround(o.gap))});
    int whole = int(flat.size());
    auto put = [&](V3 p) { result.nodes.insert(result.nodes.end(), {p.x, p.y, p.z}); };
    for (int k = 0; k <= 2 * layers; k++) {  // each layer's section, and its corners halfway to the next
        V3 off = way.along * (way.height * k / (2 * layers));
        for (int i = 0; i < (k % 2 ? corners : whole); i++) put(flat[i] + off);
    }
    auto node = [&](int i, int half) { return (half / 2) * (whole + corners) + (half % 2 ? whole : 0) + i; };
    auto side = [&](int face, int element, std::initializer_list<int> nodes) {
        result.boundary.insert(result.boundary.end(), {face, element});
        result.boundary.insert(result.boundary.end(), nodes.begin(), nodes.end());
        result.boundary.insert(result.boundary.end(), SIDE - 2 - nodes.size(), -1);
    };
    result.starts.push_back(0);
    for (int k = 0; k < layers; k++) {
        int low = 2 * k, high = low + 2;
        for (auto& cell : f.cells) {
            int n = Section::corners(cell), c[4], m[4];
            for (int i = 0; i < n; i++) c[i] = cell[n - 1 - i];  // the other way round, to face along the sweep
            for (int i = 0; i < n; i++) m[i] = mid(c[i], c[(i + 1) % n]);
            int element = int(result.starts.size()) - 1;
            for (int at : {low, high})
                for (int i = 0; i < n; i++) result.elements.push_back(node(c[i], at));
            for (int at : {low, high})
                for (int i = 0; i < n; i++) result.elements.push_back(node(m[i], at));
            for (int i = 0; i < n; i++) result.elements.push_back(node(c[i], low + 1));
            result.starts.push_back(int(result.elements.size()));
            auto cap = [&](int face, int at, bool back) {
                int q[4], r[4];
                for (int i = 0; i < n; i++) q[i] = back ? c[n - 1 - i] : c[i];
                for (int i = 0; i < n; i++) r[i] = mid(q[i], q[(i + 1) % n]);
                if (n == 3) side(face, element, {node(q[0], at), node(q[1], at), node(q[2], at), node(r[0], at), node(r[1], at), node(r[2], at)});
                else side(face, element, {node(q[0], at), node(q[1], at), node(q[2], at), node(q[3], at), node(r[0], at), node(r[1], at), node(r[2], at), node(r[3], at)});
            };
            if (k == 0) cap(way.source, low, true);
            if (k == layers - 1) cap(way.target, high, false);
            for (int i = 0; i < n; i++) {
                int a = c[i], b = c[(i + 1) % n];
                auto on = f.rim.find(edgeKey(a, b));
                if (on != f.rim.end())
                    side(on->second, element, {node(a, low), node(b, low), node(b, high), node(a, high), node(m[i], low),
                                               node(b, low + 1), node(m[i], high), node(a, low + 1)});
            }
        }
    }
    result.swept = true;
    return true;
}

}  // namespace
