#include "ui_color_preview.h"
#include <stdio.h>

typedef struct {
    const char *label;
    uint32_t rgb;
} color_sample_t;

static const color_sample_t samples[] = {
    {"A · 首版底色", 0xF5F4EC},
    {"B · 当前底色", 0xF4EDE4},
    {"C · 中性浅灰", 0xF2F2F2},
    {"D · 暖灰",     0xF4E6E6},
    {"E · 微粉灰",   0xF2E2E8},
    {"F · 米色",     0xF2E6D8},
};
static const color_sample_t references[] = {
    {"白", 0xFFFFFF}, {"浅灰", 0xD0D0D0}, {"灰", 0x808080},
    {"红", 0xFF0000}, {"绿", 0x00FF00}, {"蓝", 0x0000FF},
};

static lv_obj_t *screen, *return_to, *overview, *full_view, *full_label;
static const lv_font_t *body_font;

static void solid(lv_obj_t *object, uint32_t rgb)
{
    lv_obj_remove_style_all(object);
    lv_obj_set_style_bg_color(object, lv_color_hex(rgb), 0);
    lv_obj_set_style_bg_opa(object, LV_OPA_COVER, 0);
    lv_obj_remove_flag(object, LV_OBJ_FLAG_SCROLLABLE);
}

static lv_obj_t *label(lv_obj_t *parent, const char *text, uint32_t rgb)
{
    lv_obj_t *object = lv_label_create(parent);
    lv_label_set_text(object, text);
    lv_obj_set_style_text_font(object, body_font, 0);
    lv_obj_set_style_text_color(object, lv_color_hex(rgb), 0);
    return object;
}

static lv_obj_t *back_button(lv_obj_t *parent, const char *text,
                             lv_event_cb_t callback, int margin, int top)
{
    lv_obj_t *button = lv_button_create(parent);
    solid(button, 0xFFFFFF);
    lv_obj_set_size(button, 176, 56);
    lv_obj_set_pos(button, margin, top);
    lv_obj_set_style_radius(button, 12, 0);
    lv_obj_t *caption = label(button, text, 0x202020);
    lv_obj_center(caption);
    lv_obj_add_event_cb(button, callback, LV_EVENT_CLICKED, NULL);
    return button;
}

static void close_preview(lv_event_t *event)
{
    (void)event;
    if (!screen || !return_to) return;
    lv_obj_t *old = screen;
    lv_screen_load(return_to);
    screen = return_to = overview = full_view = full_label = NULL;
    lv_obj_delete_async(old);
}

static void show_overview(lv_event_t *event)
{
    (void)event;
    lv_obj_add_flag(full_view, LV_OBJ_FLAG_HIDDEN);
    lv_obj_remove_flag(overview, LV_OBJ_FLAG_HIDDEN);
}

static void show_sample(lv_event_t *event)
{
    size_t index = (size_t)(uintptr_t)lv_event_get_user_data(event);
    if (index >= sizeof(samples) / sizeof(samples[0])) return;
    lv_obj_set_style_bg_color(full_view, lv_color_hex(samples[index].rgb), 0);
    char text[96];
    snprintf(text, sizeof(text), "%s   #%06lX", samples[index].label,
             (unsigned long)samples[index].rgb);
    lv_label_set_text(full_label, text);
    lv_obj_add_flag(overview, LV_OBJ_FLAG_HIDDEN);
    lv_obj_remove_flag(full_view, LV_OBJ_FLAG_HIDDEN);
}

void shiyu_color_preview_open(lv_obj_t *return_screen, const lv_font_t *font)
{
    if (screen || !return_screen || !font) return;
    return_to = return_screen;
    body_font = font;
    int width = lv_display_get_horizontal_resolution(NULL);
    int height = lv_display_get_vertical_resolution(NULL);
    int margin = width / 28;
    int gap = width / 64;
    int inner = width - 2 * margin;

    screen = lv_obj_create(NULL);
    solid(screen, 0xD0D0D0);
    overview = lv_obj_create(screen);
    solid(overview, 0xD0D0D0);
    lv_obj_set_size(overview, LV_PCT(100), LV_PCT(100));
    back_button(overview, LV_SYMBOL_LEFT " 返回设置", close_preview, margin, height / 25);
    lv_obj_t *title = label(overview, "颜色对比 · 轻触色块放大", 0x202020);
    lv_obj_set_pos(title, margin + 204, height / 16);

    int strip_top = height / 6;
    for (size_t i = 0; i < sizeof(references) / sizeof(references[0]); ++i) {
        int left = (int)i * inner / 6;
        int right = (int)(i + 1) * inner / 6;
        lv_obj_t *block = lv_obj_create(overview);
        solid(block, references[i].rgb);
        lv_obj_set_pos(block, margin + left, strip_top);
        lv_obj_set_size(block, right - left, height / 10);
        uint32_t ink = (i == 2 || i == 5) ? 0xFFFFFF : 0x101010;
        lv_obj_t *name = label(block, references[i].label, ink);
        lv_obj_center(name);
    }

    int grid_top = height * 31 / 100;
    int tile_width = (inner - 2 * gap) / 3;
    int tile_height = height / 4;
    for (size_t i = 0; i < sizeof(samples) / sizeof(samples[0]); ++i) {
        lv_obj_t *tile = lv_button_create(overview);
        solid(tile, samples[i].rgb);
        lv_obj_set_style_radius(tile, 8, 0);
        lv_obj_set_pos(tile, margin + (int)(i % 3) * (tile_width + gap),
                       grid_top + (int)(i / 3) * (tile_height + gap));
        lv_obj_set_size(tile, tile_width, tile_height);
        lv_obj_add_event_cb(tile, show_sample, LV_EVENT_CLICKED, (void *)(uintptr_t)i);
        lv_obj_t *name = label(tile, samples[i].label, 0x202020);
        lv_obj_align(name, LV_ALIGN_TOP_LEFT, 20, 20);
        char hex[16];
        snprintf(hex, sizeof(hex), "#%06lX", (unsigned long)samples[i].rgb);
        lv_obj_t *value = label(tile, hex, 0x404040);
        lv_obj_align(value, LV_ALIGN_BOTTOM_LEFT, 20, -18);
    }
    lv_obj_t *hint = label(overview, "只做颜色对比，不会保存设置。选好后告诉我编号。", 0x202020);
    lv_obj_align(hint, LV_ALIGN_BOTTOM_LEFT, margin, -height / 20);

    full_view = lv_obj_create(screen);
    solid(full_view, samples[0].rgb);
    lv_obj_set_size(full_view, LV_PCT(100), LV_PCT(100));
    back_button(full_view, LV_SYMBOL_LEFT " 返回对比", show_overview, margin, height / 25);
    full_label = label(full_view, "", 0x202020);
    lv_obj_set_style_bg_color(full_label, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(full_label, LV_OPA_COVER, 0);
    lv_obj_set_style_pad_all(full_label, 12, 0);
    lv_obj_align(full_label, LV_ALIGN_BOTTOM_LEFT, margin, -height / 20);
    lv_obj_add_flag(full_view, LV_OBJ_FLAG_HIDDEN);
    lv_screen_load(screen);
}
