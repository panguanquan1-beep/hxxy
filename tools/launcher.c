#define _GNU_SOURCE
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv) {
    char exe[PATH_MAX];
    ssize_t n = readlink("/proc/self/exe", exe, sizeof(exe) - 1);
    if (n < 0) return 1;
    exe[n] = '\0';
    char *slash = strrchr(exe, '/');
    if (!slash) return 1;
    *slash = '\0';
    char server[PATH_MAX];
    if (snprintf(server, sizeof(server), "%s/../server.js", exe) >= (int)sizeof(server)) return 1;
    char **args = calloc((size_t)argc + 2, sizeof(char *));
    if (!args) return 1;
    args[0] = "node";
    args[1] = server;
    for (int i = 1; i < argc; i++) args[i + 1] = argv[i];
    execvp("node", args);
    perror("node");
    return 1;
}
