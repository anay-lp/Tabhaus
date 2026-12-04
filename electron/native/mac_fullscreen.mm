#define NAPI_VERSION 8
#include <node_api.h>
#import <Cocoa/Cocoa.h>

static void ApplyHideToolbar(NSWindow *mainWin) {
  if (!mainWin) return;

  mainWin.titlebarAppearsTransparent = YES;
  mainWin.titleVisibility = NSWindowTitleHidden;

  for (NSWindow *win in [NSApp windows]) {
    NSString *cls = NSStringFromClass([win class]);
    if ([cls containsString:@"NSToolbarFullScreenWindow"]) {
      if (win.alphaValue != 0.0) {
        [win setAlphaValue:0.0];
      }
      if (!win.ignoresMouseEvents) {
        [win setIgnoresMouseEvents:YES];
      }
      if (win.hasShadow) {
        [win setHasShadow:NO];
      }
      if (win.isOpaque) {
        [win setOpaque:NO];
      }
      [win setBackgroundColor:[NSColor clearColor]];
      if (win.contentView && !win.contentView.hidden) {
        win.contentView.hidden = YES;
      }
    }
  }
}

static napi_value HideFullScreenToolbar(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc < 1) {
    return nullptr;
  }

  bool isBuffer = false;
  napi_is_buffer(env, args[0], &isBuffer);
  if (!isBuffer) {
    return nullptr;
  }

  void *data = nullptr;
  size_t length = 0;
  napi_get_buffer_info(env, args[0], &data, &length);

  if (!data || length < sizeof(void *)) {
    return nullptr;
  }

  @autoreleasepool {
    @try {
      void *rawPtr = *reinterpret_cast<void **>(data);
      NSView *view = (__bridge NSView *)rawPtr;
      if (view && [view isKindOfClass:[NSView class]]) {
        NSWindow *win = [view window];
        if (win) {
          if ([NSThread isMainThread]) {
            ApplyHideToolbar(win);
          } else {
            dispatch_async(dispatch_get_main_queue(), ^{
              ApplyHideToolbar(win);
            });
          }
        }
      }
    } @catch (NSException *exception) {
      // Ignore any unexpected AppKit exceptions
    }
  }

  return nullptr;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value fn;
  napi_create_function(env, "hideFullScreenToolbar", NAPI_AUTO_LENGTH, HideFullScreenToolbar, nullptr, &fn);
  napi_set_named_property(env, exports, "hideFullScreenToolbar", fn);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
