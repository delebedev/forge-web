package org.teavm.classlib.java.util.concurrent;
import java.util.function.*;
public interface TCompletionStage<T> {
    <U> TCompletionStage<U> thenApply(Function<? super T, ? extends U> fn);
    TCompletionStage<Void> thenAccept(Consumer<? super T> action);
    TCompletionStage<Void> thenRun(Runnable action);
    <U> TCompletionStage<U> thenCompose(Function<? super T, ? extends TCompletionStage<U>> fn);
    TCompletionStage<T> whenComplete(BiConsumer<? super T, ? super Throwable> action);
    <U> TCompletionStage<U> handle(BiFunction<? super T, Throwable, ? extends U> fn);
    TCompletionStage<T> exceptionally(Function<Throwable, ? extends T> fn);
    TCompletableFuture<T> toCompletableFuture();
}
