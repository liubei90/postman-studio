/* Postman Studio Windows GUI launcher for the Weststar desktop shell.
 * Starts node\node.exe app\main.mjs from the installation directory without
 * showing a console window, waits for it, and reports startup failures.
 */
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <wchar.h>

static void show_error(const wchar_t *message) {
    MessageBoxW(NULL, message, L"Postman Studio", MB_OK | MB_ICONERROR);
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR command_line, int show_command) {
    (void)instance;
    (void)previous;
    (void)command_line;
    (void)show_command;

    wchar_t root[4096];
    DWORD length = GetModuleFileNameW(NULL, root, 4096);
    if (length == 0 || length >= 4096) {
        show_error(L"Cannot determine the Postman Studio installation directory.");
        return 1;
    }
    wchar_t *slash = wcsrchr(root, L'\\');
    if (slash == NULL) {
        show_error(L"Cannot determine the Postman Studio installation directory.");
        return 1;
    }
    *slash = L'\0';

    wchar_t node_path[4096];
    wchar_t main_path[4096];
    wchar_t command[8192];
    _snwprintf(node_path, 4096, L"%ls\\node\\node.exe", root);
    _snwprintf(main_path, 4096, L"%ls\\app\\main.mjs", root);
    if (GetFileAttributesW(node_path) == INVALID_FILE_ATTRIBUTES) {
        show_error(L"Postman Studio is incomplete: node\\node.exe was not found. Reinstall the application.");
        return 1;
    }
    if (GetFileAttributesW(main_path) == INVALID_FILE_ATTRIBUTES) {
        show_error(L"Postman Studio is incomplete: app\\main.mjs was not found. Reinstall the application.");
        return 1;
    }
    _snwprintf(command, 8192, L"\"%ls\" \"%ls\"", node_path, main_path);

    STARTUPINFOW startup;
    PROCESS_INFORMATION process;
    ZeroMemory(&startup, sizeof(startup));
    ZeroMemory(&process, sizeof(process));
    startup.cb = sizeof(startup);
    if (!CreateProcessW(node_path, command, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, root, &startup, &process)) {
        show_error(L"Could not start the Postman Studio runtime (node\\node.exe).");
        return 1;
    }
    WaitForSingleObject(process.hProcess, INFINITE);
    DWORD exit_code = 0;
    GetExitCodeProcess(process.hProcess, &exit_code);
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    if (exit_code != 0) {
        wchar_t message[512];
        _snwprintf(message, 512, L"Postman Studio exited with code %lu. See desktop.log in the Postman Studio data directory for details.", (unsigned long)exit_code);
        show_error(message);
    }
    return (int)exit_code;
}
