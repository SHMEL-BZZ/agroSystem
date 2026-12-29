#include <node_api.h>
#include <stdint.h>
#include <string.h>

extern int check_password(const uint8_t* buf, int len);

static napi_value CheckPassword(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || argc < 1) {
        napi_throw_error(env, NULL, "Expected one string argument");
        return NULL;
    }

    size_t len = 0;
    if (napi_get_value_string_utf8(env, args[0], NULL, 0, &len) != napi_ok) {
        napi_throw_type_error(env, NULL, "Argument must be a string");
        return NULL;
    }

#ifdef DEBUG
    // Отладочная конфигурация (-DDEBUG): проверка активна.
    // В выпускной (-DNDEBUG) этот блок полностью удаляется препроцессором.
    if (!(len >= 1 && len < 256)) {
        napi_throw_error(env, "ASSERT_ERROR", "AssertionError: len >= 1 && len < 256");
        return NULL;
    }
#endif

    char buf[256];
    size_t copied = 0;
    napi_get_value_string_utf8(env, args[0], buf, sizeof(buf), &copied);

    int result = check_password((const uint8_t*)buf, (int)copied);

    napi_value ret;
    napi_create_int32(env, result, &ret);
    return ret;
}

NAPI_MODULE_INIT() {
    napi_value fn;
    napi_create_function(env, "checkPassword", NAPI_AUTO_LENGTH, CheckPassword, NULL, &fn);
    napi_set_named_property(env, exports, "checkPassword", fn);
    return exports;
}