/* Force-included into CalculiX's C: one thread. A thread's work is done as it's created, which its threads allow, as
   they share nothing until they're joined. WebAssembly's own threads need a page to give up embedding anything else. */
#include <pthread.h>
static inline int yy_create(pthread_t *t, const pthread_attr_t *a, void *(*f)(void *), void *x) {
    (void)a;
    *t = 0;
    f(x);
    return 0;
}
static inline int yy_join(pthread_t t, void **r) {
    (void)t;
    if (r) *r = 0;
    return 0;
}
#define pthread_create yy_create
#define pthread_join yy_join
