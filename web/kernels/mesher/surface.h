// A part's surface: triangles, each on one of its CAD faces, and what the mesher's steps ask of them. (mesher.cpp has the
// whole of how a part's meshed.)
#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <unordered_map>
#include <utility>
#include <vector>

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

}  // namespace
